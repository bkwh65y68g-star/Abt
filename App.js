
import React, { useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  SafeAreaView,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import * as DocumentPicker from "expo-document-picker";
import * as FileSystem from "expo-file-system";
import * as Sharing from "expo-sharing";

const FORM_OPTIONS = [
  "Footing Forms",
  "Wall Forms",
  "Curb Forms",
  "Slab Edge Forms",
  "Plywood Forms",
  "Metal Forms",
  "Custom Forms",
];

const defaultResults = {
  bolts: [],
  forms: [],
  notes: [],
  totals: {
    anchor_bolts: 0,
    bolt_types: 0,
    form_linear_feet: 0,
    form_pieces: 0,
    form_types: 0,
  },
};

function Field({ label, value, onChangeText, keyboardType = "default", placeholder = "" }) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        style={styles.input}
        value={String(value ?? "")}
        onChangeText={onChangeText}
        keyboardType={keyboardType}
        placeholder={placeholder}
        placeholderTextColor="#64748b"
        autoCapitalize="none"
      />
    </View>
  );
}

function Button({ title, onPress, secondary = false, disabled = false }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [
        styles.button,
        secondary && styles.buttonSecondary,
        disabled && styles.buttonDisabled,
        pressed && !disabled && { opacity: 0.8 },
      ]}
    >
      <Text style={[styles.buttonText, secondary && styles.buttonSecondaryText]}>{title}</Text>
    </Pressable>
  );
}

function SummaryCard({ value, label }) {
  return (
    <View style={styles.summaryCard}>
      <Text style={styles.summaryValue}>{value}</Text>
      <Text style={styles.summaryLabel}>{label}</Text>
    </View>
  );
}

export default function App() {
  const [serverUrl, setServerUrl] = useState("http://192.168.1.100:8000");
  const [pdf, setPdf] = useState(null);
  const [defaultFormType, setDefaultFormType] = useState("Footing Forms");
  const [pieceLength, setPieceLength] = useState("8");
  const [wastePercent, setWastePercent] = useState("5");
  const [useOcr, setUseOcr] = useState(true);
  const [loading, setLoading] = useState(false);
  const [results, setResults] = useState(defaultResults);
  const [status, setStatus] = useState("Choose a PDF plan to begin.");

  const choosePdf = async () => {
    const picked = await DocumentPicker.getDocumentAsync({
      type: "application/pdf",
      copyToCacheDirectory: true,
      multiple: false,
    });
    if (!picked.canceled && picked.assets?.length) {
      setPdf(picked.assets[0]);
      setStatus(`Selected: ${picked.assets[0].name}`);
    }
  };

  const analyze = async () => {
    if (!pdf) {
      Alert.alert("Choose a PDF", "Select a construction plan PDF first.");
      return;
    }
    const cleanUrl = serverUrl.trim().replace(/\/+$/, "");
    if (!cleanUrl) {
      Alert.alert("Server address needed", "Enter the takeoff server URL.");
      return;
    }

    setLoading(true);
    setStatus("Uploading and analyzing the PDF…");
    try {
      const form = new FormData();
      form.append("pdf", {
        uri: pdf.uri,
        name: pdf.name || "plan.pdf",
        type: pdf.mimeType || "application/pdf",
      });
      form.append("default_form_type", defaultFormType);
      form.append("piece_length", pieceLength);
      form.append("waste_percent", wastePercent);
      form.append("use_ocr", useOcr ? "true" : "false");

      const response = await fetch(`${cleanUrl}/analyze`, {
        method: "POST",
        body: form,
        headers: { Accept: "application/json" },
      });
      const text = await response.text();
      if (!response.ok) throw new Error(text || `Server error ${response.status}`);
      const json = JSON.parse(text);
      setResults(json);
      setStatus(`Finished: ${json.file_name || pdf.name}`);
    } catch (error) {
      setStatus(`Error: ${error.message}`);
      Alert.alert(
        "Could not analyze",
        "Check that the server is running, both devices are on the same Wi-Fi, and the server address is correct."
      );
    } finally {
      setLoading(false);
    }
  };

  const exportCsv = async () => {
    const lines = [
      "CATEGORY,TYPE,DIAMETER,LENGTH,GRADE,QUANTITY,SIZE,LINEAR FEET,PIECE LENGTH,WASTE %,PIECES NEEDED,PAGES",
    ];
    results.bolts.forEach((b) => {
      lines.push(
        [
          "Anchor Bolt",
          b.bolt_type,
          b.diameter,
          b.length,
          b.grade,
          b.quantity,
          "",
          "",
          "",
          "",
          "",
          b.pages,
        ]
          .map(csv)
          .join(",")
      );
    });
    results.forms.forEach((f) => {
      lines.push(
        [
          "Forms",
          f.form_type,
          "",
          "",
          "",
          "",
          f.size,
          f.linear_feet,
          f.piece_length,
          f.waste_percent,
          f.pieces_needed,
          f.pages,
        ]
          .map(csv)
          .join(",")
      );
    });

    const path = `${FileSystem.cacheDirectory}anchor-form-takeoff.csv`;
    await FileSystem.writeAsStringAsync(path, lines.join("\n"), {
      encoding: FileSystem.EncodingType.UTF8,
    });
    if (await Sharing.isAvailableAsync()) {
      await Sharing.shareAsync(path, {
        mimeType: "text/csv",
        dialogTitle: "Share Takeoff Report",
      });
    } else {
      await Share.share({ message: lines.join("\n") });
    }
  };

  const updateBolt = (index, key, value) => {
    setResults((old) => {
      const bolts = old.bolts.map((row, i) => (i === index ? { ...row, [key]: value } : row));
      return { ...old, bolts, totals: recalc(bolts, old.forms) };
    });
  };

  const updateForm = (index, key, value) => {
    setResults((old) => {
      const forms = old.forms.map((row, i) => {
        if (i !== index) return row;
        const updated = { ...row, [key]: value };
        const lf = Number(updated.linear_feet) || 0;
        const pl = Math.max(0.01, Number(updated.piece_length) || 8);
        const waste = Number(updated.waste_percent) || 0;
        updated.pieces_needed = Math.ceil((lf * (1 + waste / 100)) / pl);
        return updated;
      });
      return { ...old, forms, totals: recalc(old.bolts, forms) };
    });
  };

  const addBolt = () => {
    setResults((old) => {
      const bolts = [
        ...old.bolts,
        { bolt_type: "Anchor Bolt", diameter: "", length: "", grade: "", quantity: 1, pages: "Manual" },
      ];
      return { ...old, bolts, totals: recalc(bolts, old.forms) };
    });
  };

  const addForm = () => {
    setResults((old) => {
      const forms = [
        ...old.forms,
        {
          form_type: defaultFormType,
          size: "",
          linear_feet: 0,
          piece_length: Number(pieceLength) || 8,
          waste_percent: Number(wastePercent) || 5,
          pieces_needed: 0,
          pages: "Manual",
        },
      ];
      return { ...old, forms, totals: recalc(old.bolts, forms) };
    });
  };

  return (
    <SafeAreaView style={styles.safe}>
      <KeyboardAvoidingView
        style={styles.safe}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <ScrollView contentContainerStyle={styles.container}>
          <Text style={styles.title}>Anchor Bolt & Form Takeoff</Text>
          <Text style={styles.subtitle}>
            Upload a plan PDF and receive grouped anchor-bolt and form totals.
          </Text>

          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Connection</Text>
            <Field
              label="Takeoff server URL"
              value={serverUrl}
              onChangeText={setServerUrl}
              placeholder="http://192.168.1.100:8000"
            />
            <Text style={styles.help}>
              Use the Windows computer’s local IP address while both devices are on the same Wi-Fi.
            </Text>
          </View>

          <View style={styles.card}>
            <Text style={styles.sectionTitle}>PDF Plan</Text>
            <Button title={pdf ? `Selected: ${pdf.name}` : "Choose PDF"} onPress={choosePdf} secondary />
            <View style={styles.spacer} />
            <Text style={styles.label}>Default form option</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              <View style={styles.chips}>
                {FORM_OPTIONS.map((item) => (
                  <Pressable
                    key={item}
                    onPress={() => setDefaultFormType(item)}
                    style={[styles.chip, defaultFormType === item && styles.chipActive]}
                  >
                    <Text style={[styles.chipText, defaultFormType === item && styles.chipTextActive]}>
                      {item}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </ScrollView>
            <View style={styles.row}>
              <View style={styles.flex}>
                <Field label="Piece length (ft)" value={pieceLength} onChangeText={setPieceLength} keyboardType="decimal-pad" />
              </View>
              <View style={styles.flex}>
                <Field label="Waste %" value={wastePercent} onChangeText={setWastePercent} keyboardType="decimal-pad" />
              </View>
            </View>
            <Pressable onPress={() => setUseOcr((x) => !x)} style={styles.checkRow}>
              <View style={[styles.checkbox, useOcr && styles.checkboxOn]} />
              <Text style={styles.checkText}>Use OCR for scanned/image-only plans</Text>
            </Pressable>
            <Button title="Analyze PDF" onPress={analyze} disabled={loading} />
            {loading && <ActivityIndicator size="large" style={{ marginTop: 12 }} />}
            <Text style={styles.status}>{status}</Text>
          </View>

          <View style={styles.summaryGrid}>
            <SummaryCard value={results.totals.anchor_bolts} label="Anchor bolts" />
            <SummaryCard value={results.totals.bolt_types} label="Bolt types/sizes" />
            <SummaryCard value={Number(results.totals.form_linear_feet || 0).toFixed(2)} label="Form feet" />
            <SummaryCard value={results.totals.form_pieces} label="Form pieces" />
          </View>

          <View style={styles.card}>
            <View style={styles.headingRow}>
              <Text style={styles.sectionTitle}>Anchor Bolts</Text>
              <Button title="+ Add" onPress={addBolt} secondary />
            </View>
            {results.bolts.length === 0 ? (
              <Text style={styles.empty}>No anchor bolts detected yet.</Text>
            ) : (
              results.bolts.map((b, i) => (
                <View key={`b-${i}`} style={styles.resultCard}>
                  <Field label="Type" value={b.bolt_type} onChangeText={(v) => updateBolt(i, "bolt_type", v)} />
                  <View style={styles.row}>
                    <View style={styles.flex}><Field label="Diameter" value={b.diameter} onChangeText={(v) => updateBolt(i, "diameter", v)} /></View>
                    <View style={styles.flex}><Field label="Length" value={b.length} onChangeText={(v) => updateBolt(i, "length", v)} /></View>
                  </View>
                  <View style={styles.row}>
                    <View style={styles.flex}><Field label="Grade" value={b.grade} onChangeText={(v) => updateBolt(i, "grade", v)} /></View>
                    <View style={styles.flex}><Field label="Quantity" value={b.quantity} onChangeText={(v) => updateBolt(i, "quantity", Number(v) || 0)} keyboardType="number-pad" /></View>
                  </View>
                  <Text style={styles.help}>Pages: {b.pages || ""}</Text>
                </View>
              ))
            )}
          </View>

          <View style={styles.card}>
            <View style={styles.headingRow}>
              <Text style={styles.sectionTitle}>Forms</Text>
              <Button title="+ Add" onPress={addForm} secondary />
            </View>
            {results.forms.length === 0 ? (
              <Text style={styles.empty}>No form quantities detected yet.</Text>
            ) : (
              results.forms.map((f, i) => (
                <View key={`f-${i}`} style={styles.resultCard}>
                  <Field label="Form option" value={f.form_type} onChangeText={(v) => updateForm(i, "form_type", v)} />
                  <Field label="Size / height" value={f.size} onChangeText={(v) => updateForm(i, "size", v)} />
                  <View style={styles.row}>
                    <View style={styles.flex}><Field label="Linear feet" value={f.linear_feet} onChangeText={(v) => updateForm(i, "linear_feet", Number(v) || 0)} keyboardType="decimal-pad" /></View>
                    <View style={styles.flex}><Field label="Piece length" value={f.piece_length} onChangeText={(v) => updateForm(i, "piece_length", Number(v) || 8)} keyboardType="decimal-pad" /></View>
                  </View>
                  <View style={styles.row}>
                    <View style={styles.flex}><Field label="Waste %" value={f.waste_percent} onChangeText={(v) => updateForm(i, "waste_percent", Number(v) || 0)} keyboardType="decimal-pad" /></View>
                    <View style={styles.flex}>
                      <Text style={styles.label}>Pieces needed</Text>
                      <View style={styles.readonly}><Text style={styles.readonlyText}>{f.pieces_needed}</Text></View>
                    </View>
                  </View>
                  <Text style={styles.help}>Pages: {f.pages || ""}</Text>
                </View>
              ))
            )}
          </View>

          <View style={styles.card}>
            <Button title="Share CSV Report" onPress={exportCsv} secondary />
            <Text style={styles.warning}>
              Always review detected items before ordering. Symbol-only drawings may need manual correction or custom model training.
            </Text>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function csv(value) {
  const text = String(value ?? "");
  return `"${text.replace(/"/g, '""')}"`;
}

function recalc(bolts, forms) {
  return {
    anchor_bolts: bolts.reduce((sum, x) => sum + (Number(x.quantity) || 0), 0),
    bolt_types: bolts.length,
    form_linear_feet: forms.reduce((sum, x) => sum + (Number(x.linear_feet) || 0), 0),
    form_pieces: forms.reduce((sum, x) => sum + (Number(x.pieces_needed) || 0), 0),
    form_types: forms.length,
  };
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: "#0f172a" },
  container: { padding: 14, paddingBottom: 40 },
  title: { color: "#f8fafc", fontSize: 24, fontWeight: "800", marginTop: 8 },
  subtitle: { color: "#94a3b8", fontSize: 13, marginTop: 4, marginBottom: 12 },
  card: { backgroundColor: "#111827", borderColor: "#334155", borderWidth: 1, borderRadius: 14, padding: 14, marginBottom: 12 },
  sectionTitle: { color: "#f8fafc", fontSize: 17, fontWeight: "800", marginBottom: 10 },
  field: { marginBottom: 10 },
  label: { color: "#cbd5e1", fontSize: 12, marginBottom: 5 },
  input: { backgroundColor: "#0f172a", borderColor: "#334155", borderWidth: 1, color: "#fff", padding: 11, borderRadius: 9, minHeight: 44 },
  button: { backgroundColor: "#22c55e", paddingVertical: 12, paddingHorizontal: 14, borderRadius: 9, alignItems: "center" },
  buttonSecondary: { backgroundColor: "#38bdf8" },
  buttonDisabled: { opacity: 0.45 },
  buttonText: { color: "#052e16", fontWeight: "800" },
  buttonSecondaryText: { color: "#082f49" },
  spacer: { height: 10 },
  help: { color: "#94a3b8", fontSize: 11, lineHeight: 16 },
  warning: { color: "#fbbf24", fontSize: 12, lineHeight: 17, marginTop: 10 },
  status: { color: "#cbd5e1", fontSize: 12, marginTop: 10 },
  row: { flexDirection: "row", gap: 10 },
  flex: { flex: 1 },
  chips: { flexDirection: "row", gap: 7, paddingBottom: 12 },
  chip: { borderColor: "#334155", borderWidth: 1, borderRadius: 999, paddingVertical: 8, paddingHorizontal: 11, backgroundColor: "#0f172a" },
  chipActive: { backgroundColor: "#38bdf8" },
  chipText: { color: "#cbd5e1", fontSize: 12 },
  chipTextActive: { color: "#082f49", fontWeight: "800" },
  checkRow: { flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 12 },
  checkbox: { width: 20, height: 20, borderWidth: 2, borderColor: "#64748b", borderRadius: 4 },
  checkboxOn: { backgroundColor: "#22c55e", borderColor: "#22c55e" },
  checkText: { color: "#cbd5e1", fontSize: 12 },
  summaryGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 12 },
  summaryCard: { width: "48%", backgroundColor: "#111827", borderColor: "#334155", borderWidth: 1, borderRadius: 12, padding: 12, alignItems: "center" },
  summaryValue: { color: "#86efac", fontWeight: "800", fontSize: 24 },
  summaryLabel: { color: "#94a3b8", fontSize: 11, marginTop: 2 },
  headingRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 8 },
  resultCard: { backgroundColor: "#1f2937", borderRadius: 11, padding: 11, marginBottom: 10 },
  readonly: { backgroundColor: "#0f172a", borderColor: "#334155", borderWidth: 1, borderRadius: 9, minHeight: 44, justifyContent: "center", paddingHorizontal: 11 },
  readonlyText: { color: "#86efac", fontSize: 17, fontWeight: "800" },
  empty: { color: "#94a3b8", fontSize: 13 },
});
