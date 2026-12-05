import { useEffect, useRef, useState } from "react";
import {
  View, Text, TextInput, TouchableOpacity, FlatList, Linking, Animated, Easing,
  KeyboardAvoidingView, Platform, StatusBar, Modal, ScrollView,
} from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Speech from "expo-speech";
import * as FileSystem from "expo-file-system";
import { Audio } from "expo-av";
import { ExpoSpeechRecognitionModule, useSpeechRecognitionEvent } from "expo-speech-recognition";

const ENDERECO_PADRAO = "https://jarvis-assistente-pessoal-vqzp.netlify.app";
const COR = "#2de2ff";
const FUNDO = "#01060d";

type Mensagem = { id: string; quem: "eu" | "jarvis" | "aviso"; texto: string };
type Ajustes = { endereco: string; codigo: string; voz: boolean; trato: string };

const ajustesPadrao: Ajustes = { endereco: ENDERECO_PADRAO, codigo: "", voz: true, trato: "senhor" };

function promptSistema(trato: string, notas: string[]) {
  const agora = new Date().toLocaleString("pt-BR", { dateStyle: "full", timeStyle: "short" });
  return (
    "Você é o J.A.R.V.I.S., a inteligência artificial pessoal do Tony Stark, agora a serviço do usuário. " +
    "Fale sempre em português do Brasil, com educação elegante, calma e um toque de humor seco. " +
    (trato ? `Chame o usuário de "${trato}". ` : "") +
    "Suas respostas serão lidas em voz alta: no máximo 3 frases curtas, sem listas, sem emojis, sem formatação. " +
    "Você controla o celular. Quando o usuário pedir uma dessas ações, termine a resposta com UMA etiqueta: " +
    "[[whatsapp|numero com DDD|texto]], [[ligar|numero]], [[email|endereco|assunto]], [[mapa|lugar]], " +
    "[[youtube|busca]], [[pesquisar|busca]], [[site|endereco]], [[nota|texto a guardar]]. " +
    "Use [[nota|...]] quando ele pedir para anotar ou lembrar de algo. " +
    (notas.length ? "Notas guardadas dele: " + notas.slice(-10).join("; ") + ". " : "") +
    "Se não souber algo, diga com sinceridade. Data e hora atuais: " + agora + "."
  );
}

export default function App() {
  const [ajustes, setAjustes] = useState<Ajustes>(ajustesPadrao);
  const [carregado, setCarregado] = useState(false);
  const [mensagens, setMensagens] = useState<Mensagem[]>([]);
  const [historico, setHistorico] = useState<{ role: string; content: string }[]>([]);
  const [notas, setNotas] = useState<string[]>([]);
  const [texto, setTexto] = useState("");
  const [estado, setEstado] = useState<"espera" | "ouvindo" | "pensando" | "falando">("espera");
  const [legenda, setLegenda] = useState("");
  const [abrirAjustes, setAbrirAjustes] = useState(false);
  const lista = useRef<FlatList>(null);
  const pulso = useRef(new Animated.Value(0)).current;
  const som = useRef<Audio.Sound | null>(null);

  // carrega o que ficou guardado no aparelho
  useEffect(() => {
    (async () => {
      const a = await AsyncStorage.getItem("jarvis_ajustes");
      const h = await AsyncStorage.getItem("jarvis_historico");
      const n = await AsyncStorage.getItem("jarvis_notas");
      if (a) setAjustes({ ...ajustesPadrao, ...JSON.parse(a) });
      if (h) setHistorico(JSON.parse(h));
      if (n) setNotas(JSON.parse(n));
      setCarregado(true);
    })();
    Audio.setAudioModeAsync({ playsInSilentModeIOS: true, allowsRecordingIOS: false }).catch(() => {});
  }, []);

  // animação do núcleo
  useEffect(() => {
    const volta = Animated.loop(
      Animated.sequence([
        Animated.timing(pulso, { toValue: 1, duration: estado === "espera" ? 2200 : 700, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
        Animated.timing(pulso, { toValue: 0, duration: estado === "espera" ? 2200 : 700, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
      ])
    );
    volta.start();
    return () => volta.stop();
  }, [estado]);

  function salvarAjustes(novo: Ajustes) {
    setAjustes(novo);
    AsyncStorage.setItem("jarvis_ajustes", JSON.stringify(novo));
  }

  function mostrar(quem: Mensagem["quem"], conteudo: string) {
    setMensagens((atual) => [...atual, { id: Date.now() + Math.random() + "", quem, texto: conteudo }]);
    setTimeout(() => lista.current?.scrollToEnd({ animated: true }), 80);
  }

  async function pedir(rota: string, corpo: object) {
    return fetch(ajustes.endereco.replace(/\/$/, "") + rota, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...corpo, acesso: ajustes.codigo }),
    });
  }

  /* ---------- ações no celular ---------- */
  async function executar(acao: string, dados: string[]) {
    const so = (s = "") => s.replace(/\D/g, "");
    const [a, b] = dados;
    let url = "";
    if (acao === "whatsapp") {
      const numero = so(a);
      url = `https://wa.me/${numero.startsWith("55") ? numero : "55" + numero}?text=${encodeURIComponent(b || "")}`;
    } else if (acao === "ligar") url = `tel:${so(a)}`;
    else if (acao === "email") url = `mailto:${a}?subject=${encodeURIComponent(b || "")}`;
    else if (acao === "mapa") url = `geo:0,0?q=${encodeURIComponent(a)}`;
    else if (acao === "youtube") url = `https://www.youtube.com/results?search_query=${encodeURIComponent(a)}`;
    else if (acao === "pesquisar") url = `https://www.google.com/search?q=${encodeURIComponent(a)}`;
    else if (acao === "site") url = /^https?:/.test(a) ? a : "https://" + a;
    else if (acao === "nota") {
      const novas = [...notas, a];
      setNotas(novas);
      AsyncStorage.setItem("jarvis_notas", JSON.stringify(novas));
      return;
    }
    if (url) Linking.openURL(url).catch(() => mostrar("aviso", "Não consegui abrir esse aplicativo."));
  }

  /* ---------- voz de saída ---------- */
  function vozDoAparelho(fala: string) {
    return new Promise<void>((resolve) => {
      Speech.speak(fala, { language: "pt-BR", pitch: 0.8, rate: 0.95, onDone: () => resolve(), onError: () => resolve() });
    });
  }

  async function falar(fala: string) {
    if (!ajustes.voz) return;
    setEstado("falando");
    try {
      const r = await pedir("/api/voz", { texto: fala });
      if (!r.ok) throw new Error("sem voz");
      const blob = await r.blob();
      const base64: string = await new Promise((ok, erro) => {
        const leitor = new FileReader();
        leitor.onloadend = () => ok(String(leitor.result).split(",")[1]);
        leitor.onerror = erro;
        leitor.readAsDataURL(blob);
      });
      const arquivo = FileSystem.cacheDirectory + "fala.mp3";
      await FileSystem.writeAsStringAsync(arquivo, base64, { encoding: FileSystem.EncodingType.Base64 });
      await som.current?.unloadAsync().catch(() => {});
      const { sound } = await Audio.Sound.createAsync({ uri: arquivo }, { shouldPlay: true });
      som.current = sound;
      await new Promise<void>((resolve) => {
        sound.setOnPlaybackStatusUpdate((s: any) => { if (s.didJustFinish || s.error) resolve(); });
      });
    } catch {
      await vozDoAparelho(fala);
    }
  }

  function pararFala() {
    Speech.stop();
    som.current?.stopAsync().catch(() => {});
  }

  /* ---------- conversa ---------- */
  async function enviar(pergunta: string) {
    pergunta = pergunta.trim();
    if (!pergunta) return;
    if (!ajustes.codigo) { setAbrirAjustes(true); return; }
    pararFala();
    setLegenda("");
    mostrar("eu", pergunta);

    if (/^(minhas notas|ler (as )?notas)/i.test(pergunta)) {
      const resposta = notas.length ? "Suas notas: " + notas.join("; ") + "." : "Você ainda não guardou nenhuma nota.";
      mostrar("jarvis", resposta);
      await falar(resposta);
      setEstado("espera");
      return;
    }

    const novoHistorico = [...historico, { role: "user", content: pergunta }];
    setEstado("pensando");
    try {
      const mensagensIA = [{ role: "system", content: promptSistema(ajustes.trato, notas) }, ...novoHistorico.slice(-12)];
      const r = await pedir("/api/chat", { mensagens: mensagensIA });
      if (r.status === 401) throw new Error("Código de acesso incorreto. Confira nos ajustes.");
      if (!r.ok) throw new Error("As conexões de IA falharam agora. Tente de novo em instantes.");
      const j = await r.json();

      // separa as etiquetas de ação do texto que será falado
      const etiquetas = [...String(j.resposta).matchAll(/\[\[(\w+)\|?([^\]]*)\]\]/g)];
      const limpo = String(j.resposta).replace(/\[\[[^\]]*\]\]/g, "").trim();
      const guardado = [...novoHistorico, { role: "assistant", content: limpo }].slice(-30);
      setHistorico(guardado);
      AsyncStorage.setItem("jarvis_historico", JSON.stringify(guardado));
      mostrar("jarvis", limpo);
      await falar(limpo);
      for (const e of etiquetas) await executar(e[1], e[2].split("|"));
    } catch (erro: any) {
      mostrar("aviso", erro.message || "Sem conexão com o servidor.");
    }
    setEstado("espera");
  }

  /* ---------- voz de entrada ---------- */
  useSpeechRecognitionEvent("start", () => setEstado("ouvindo"));
  useSpeechRecognitionEvent("result", (ev) => {
    const ouvido = ev.results[0]?.transcript || "";
    setLegenda(ouvido);
    if (ev.isFinal && ouvido.trim()) { setLegenda(""); enviar(ouvido); }
  });
  useSpeechRecognitionEvent("error", (ev) => {
    setEstado("espera");
    setLegenda("");
    if (ev.error === "not-allowed") mostrar("aviso", "O microfone está bloqueado. Permita nas configurações do Android.");
    else if (ev.error !== "no-speech" && ev.error !== "aborted") mostrar("aviso", "Não consegui ouvir. Tente de novo.");
  });
  useSpeechRecognitionEvent("end", () => setEstado((e) => (e === "ouvindo" ? "espera" : e)));

  async function ouvir() {
    if (estado === "ouvindo") { ExpoSpeechRecognitionModule.stop(); return; }
    pararFala();
    const permissao = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
    if (!permissao.granted) { mostrar("aviso", "Sem permissão do microfone."); return; }
    ExpoSpeechRecognitionModule.start({ lang: "pt-BR", interimResults: true });
  }

  function limpar() {
    setMensagens([]);
    setHistorico([]);
    AsyncStorage.removeItem("jarvis_historico");
    setAbrirAjustes(false);
  }

  const cor = { espera: COR, ouvindo: "#46ffbe", pensando: "#ffbe46", falando: "#46c8ff" }[estado];
  const nomes = { espera: "EM ESPERA", ouvindo: "OUVINDO", pensando: "PROCESSANDO", falando: "RESPONDENDO" };
  const tamanho = pulso.interpolate({ inputRange: [0, 1], outputRange: [0.92, 1.08] });

  if (!carregado) return <View style={{ flex: 1, backgroundColor: FUNDO }} />;

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: FUNDO }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <StatusBar barStyle="light-content" backgroundColor={FUNDO} />

      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingTop: 44, paddingHorizontal: 18 }}>
        <Text style={{ color: cor, fontSize: 10, letterSpacing: 3 }}>● SISTEMA ONLINE</Text>
        <TouchableOpacity onPress={() => setAbrirAjustes(true)} style={{ borderWidth: 1, borderColor: cor + "55", padding: 7, borderRadius: 4 }}>
          <Text style={{ color: cor, fontSize: 10, letterSpacing: 2 }}>AJUSTES</Text>
        </TouchableOpacity>
      </View>

      <View style={{ alignItems: "center", marginTop: 14 }}>
        <Animated.View style={{ width: 130, height: 130, borderRadius: 65, borderWidth: 3, borderColor: cor, alignItems: "center", justifyContent: "center", transform: [{ scale: tamanho }], shadowColor: cor, shadowOpacity: 1, shadowRadius: 22, elevation: 12 }}>
          <View style={{ width: 84, height: 84, borderRadius: 42, borderWidth: 1, borderColor: cor + "99", alignItems: "center", justifyContent: "center" }}>
            <View style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: cor }} />
          </View>
        </Animated.View>
        <Text style={{ color: cor, letterSpacing: 5, fontSize: 12, marginTop: 14 }}>{nomes[estado]}</Text>
        <Text style={{ color: "#6fb3c4", fontSize: 11, minHeight: 16, marginTop: 4, paddingHorizontal: 20 }}>{legenda}</Text>
      </View>

      <FlatList
        ref={lista}
        data={mensagens}
        keyExtractor={(m) => m.id}
        style={{ flex: 1 }}
        contentContainerStyle={{ padding: 16, gap: 10 }}
        renderItem={({ item }) => (
          <View style={{
            maxWidth: "88%", padding: 11, backgroundColor: "rgba(4,26,44,0.8)", borderWidth: 1,
            alignSelf: item.quem === "eu" ? "flex-end" : item.quem === "aviso" ? "center" : "flex-start",
            borderColor: item.quem === "aviso" ? "#ffcf7a55" : COR + "38",
            borderLeftColor: item.quem === "jarvis" ? COR : COR + "38",
            borderLeftWidth: item.quem === "jarvis" ? 3 : 1,
          }}>
            <Text style={{ color: item.quem === "aviso" ? "#ffcf7a" : "#dff9ff", fontSize: 14, lineHeight: 20 }}>{item.texto}</Text>
          </View>
        )}
      />

      <View style={{ flexDirection: "row", alignItems: "center", gap: 10, padding: 12, paddingBottom: 22 }}>
        <TouchableOpacity onPress={ouvir} style={{ width: 62, height: 62, borderRadius: 31, borderWidth: 1.5, borderColor: cor, backgroundColor: cor + "18", alignItems: "center", justifyContent: "center", flexDirection: "row", gap: 4 }}>
          {[10, 22, 30, 18, 8].map((h, i) => <View key={i} style={{ width: 3, height: estado === "ouvindo" ? h + 4 : h, borderRadius: 2, backgroundColor: cor }} />)}
        </TouchableOpacity>
        <View style={{ flex: 1, flexDirection: "row", alignItems: "center", borderWidth: 1, borderColor: cor + "44", borderRadius: 28, backgroundColor: "rgba(4,26,44,0.8)" }}>
          <TextInput
            value={texto}
            onChangeText={setTexto}
            placeholder="Escreva para o Jarvis"
            placeholderTextColor="#4f8a99"
            onSubmitEditing={() => { enviar(texto); setTexto(""); }}
            returnKeyType="send"
            style={{ flex: 1, color: "#effcff", fontSize: 15, paddingHorizontal: 16, paddingVertical: 12 }}
          />
          <TouchableOpacity onPress={() => { enviar(texto); setTexto(""); }} style={{ width: 42, height: 42, margin: 3, borderRadius: 21, borderWidth: 1, borderColor: cor, alignItems: "center", justifyContent: "center" }}>
            <Text style={{ color: cor, fontSize: 20 }}>›</Text>
          </TouchableOpacity>
        </View>
      </View>

      <Modal visible={abrirAjustes || !ajustes.codigo} animationType="fade" onRequestClose={() => setAbrirAjustes(false)}>
        <ScrollView style={{ backgroundColor: FUNDO }} contentContainerStyle={{ padding: 28, paddingTop: 70, gap: 14 }}>
          <Text style={{ color: COR, letterSpacing: 5, textAlign: "center", fontSize: 13 }}>AJUSTES</Text>
          <Text style={{ color: "#6fb3c4", fontSize: 12, textAlign: "center", lineHeight: 18 }}>
            Digite o código de acesso do seu Jarvis. As chaves das IAs ficam guardadas no servidor, não no app.
          </Text>
          <TextInput
            value={ajustes.codigo}
            onChangeText={(v) => salvarAjustes({ ...ajustes, codigo: v })}
            placeholder="CÓDIGO DE ACESSO" placeholderTextColor="#4f8a99" secureTextEntry autoCapitalize="none"
            style={campo}
          />
          <TextInput
            value={ajustes.endereco}
            onChangeText={(v) => salvarAjustes({ ...ajustes, endereco: v })}
            placeholder="Endereço do servidor" placeholderTextColor="#4f8a99" autoCapitalize="none"
            style={[campo, { fontSize: 12, letterSpacing: 0 }]}
          />
          <Botao texto={ajustes.voz ? "VOZ DO JARVIS: LIGADA" : "VOZ DO JARVIS: DESLIGADA"} aoTocar={() => salvarAjustes({ ...ajustes, voz: !ajustes.voz })} />
          <Botao
            texto={"TRATAMENTO: " + (ajustes.trato ? ajustes.trato.toUpperCase() : "NENHUM")}
            aoTocar={() => salvarAjustes({ ...ajustes, trato: ajustes.trato === "senhor" ? "chefe" : ajustes.trato === "chefe" ? "" : "senhor" })}
          />
          <Botao texto="LIMPAR CONVERSA" aoTocar={limpar} />
          <Botao texto="FECHAR" aoTocar={() => ajustes.codigo && setAbrirAjustes(false)} />
        </ScrollView>
      </Modal>
    </KeyboardAvoidingView>
  );
}

const campo = {
  backgroundColor: "rgba(4,26,44,0.9)", borderWidth: 1, borderColor: COR + "38", color: "#effcff",
  fontSize: 16, padding: 14, borderRadius: 6, textAlign: "center" as const, letterSpacing: 3,
};

function Botao({ texto, aoTocar }: { texto: string; aoTocar: () => void }) {
  return (
    <TouchableOpacity onPress={aoTocar} style={{ borderWidth: 1, borderColor: COR, backgroundColor: COR + "18", padding: 14, borderRadius: 6 }}>
      <Text style={{ color: COR, letterSpacing: 3, textAlign: "center", fontSize: 12 }}>{texto}</Text>
    </TouchableOpacity>
  );
}
