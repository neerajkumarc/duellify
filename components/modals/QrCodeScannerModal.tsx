import { View, Text, Modal, StyleSheet } from "react-native";
import { CameraView } from "expo-camera";
import { colors, layout, spacing } from "../../constants/theme";
import { CTAButton } from "../Button";

const VIEWFINDER_SIZE = 250;

interface QrCodeScannerModalProps {
  visible: boolean;
  scanned: boolean;
  onBarCodeScanned: (event: { type: string; data: string }) => void;
  onClose: () => void;
}

export function QrCodeScannerModal({ visible, scanned, onBarCodeScanned, onClose }: QrCodeScannerModalProps) {
  return (
    <Modal visible={visible} animationType="slide" presentationStyle="fullScreen">
      <View style={styles.scannerContainer}>
        <CameraView
          style={StyleSheet.absoluteFillObject}
          facing="back"
          barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
          onBarcodeScanned={scanned ? undefined : onBarCodeScanned}
          autofocus="on"
        />
        <View style={styles.scannerOverlay}>
          <View style={styles.overlayTop}>
            <Text style={styles.scannerTitle}>SCAN ROOM CODE</Text>
          </View>
          <View style={styles.overlayMiddle}>
            <View style={styles.overlaySide} />
            <View style={styles.viewfinder}>
              <View style={[styles.corner, styles.cornerTL]} />
              <View style={[styles.corner, styles.cornerTR]} />
              <View style={[styles.corner, styles.cornerBL]} />
              <View style={[styles.corner, styles.cornerBR]} />
            </View>
            <View style={styles.overlaySide} />
          </View>
          <View style={styles.overlayBottom}>
            <CTAButton label="CANCEL" color="white" variant="filled" onPress={onClose} />
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  scannerContainer: { flex: 1, backgroundColor: colors.black },
  scannerOverlay: { ...StyleSheet.absoluteFillObject, justifyContent: "center", alignItems: "center" },
  overlayTop: { flex: 1, width: "100%", backgroundColor: "rgba(10, 10, 10, 0.8)", justifyContent: "flex-end", alignItems: "center", paddingBottom: spacing.xl, paddingHorizontal: spacing.xl },
  overlayMiddle: { flexDirection: "row", height: VIEWFINDER_SIZE },
  overlaySide: { flex: 1, backgroundColor: "rgba(10, 10, 10, 0.8)" },
  viewfinder: { width: VIEWFINDER_SIZE, height: VIEWFINDER_SIZE, position: "relative" },
  overlayBottom: { flex: 1, width: "100%", backgroundColor: "rgba(10, 10, 10, 0.8)", alignItems: "center", paddingTop: spacing.xl },
  scannerTitle: { fontFamily: "Anton_400Regular", color: colors.white, fontSize: 32, textAlign: "center" },
  corner: { position: "absolute", width: 32, height: 32, borderColor: colors.green },
  cornerTL: { top: 0, left: 0, borderTopWidth: 6, borderLeftWidth: 6, borderTopLeftRadius: 16 },
  cornerTR: { top: 0, right: 0, borderTopWidth: 6, borderRightWidth: 6, borderTopRightRadius: 16 },
  cornerBL: { bottom: 0, left: 0, borderBottomWidth: 6, borderLeftWidth: 6, borderBottomLeftRadius: 16 },
  cornerBR: { bottom: 0, right: 0, borderBottomWidth: 6, borderRightWidth: 6, borderBottomRightRadius: 16 },
});
