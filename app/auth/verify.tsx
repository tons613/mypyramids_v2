import { OutlinedField } from "@/components/ui/OutlinedField";
import { AuthSignOutButton } from "@/components/ui/AuthSignOutButton";
import { Colors } from "@/constants/theme";
import { useColorScheme } from "@/hooks/use-color-scheme";
import { authService } from "@/services/endpoints";
import { getApiErrorMessage } from "@/services/apiResponse";
import { auth } from "@/config/firebase";
import { getAuthDestination, loginSuccess } from "@/store/authSlice";
import { useLocalSearchParams, useRouter } from "expo-router";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { OtpInput } from "react-native-otp-entry";
import { Button, HelperText, Text } from "react-native-paper";
import { SafeAreaView } from "react-native-safe-area-context";
import { useDispatch, useSelector } from "react-redux";
import type { RootState } from "@/store";

const RESEND_COOLDOWN_SECONDS = 60;

function getParam(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

function toE164(phone: string) {
  const trimmed = phone.trim();
  if (trimmed.startsWith("+")) return trimmed;
  if (trimmed.startsWith("0")) return `+234${trimmed.slice(1)}`;
  return `+234${trimmed}`;
}

function getRetryAfterSeconds(error: unknown) {
  const response = (error as { response?: { headers?: Record<string, unknown> } } | null)?.response;
  const headers = response?.headers;
  const value = headers?.["retry-after"] ?? headers?.["Retry-After"];
  const seconds = Number(value);
  return Number.isFinite(seconds) && seconds > 0
    ? Math.ceil(seconds)
    : RESEND_COOLDOWN_SECONDS;
}

export default function VerifyScreen() {
  const params = useLocalSearchParams();
  const routePhone = getParam(params.phone);
  const initialOtpId = getParam(params.otp_id);
  const user = useSelector((state: RootState) => state.auth.user);
  const initialPhone = routePhone || user?.phone || "";
  const [phone, setPhone] = useState(initialPhone);
  const [phoneDraft, setPhoneDraft] = useState(initialPhone);
  const [otpId, setOtpId] = useState(initialOtpId || "");
  const [editingPhone, setEditingPhone] = useState(!initialPhone);
  const [code, setCode] = useState("");
  const [codeRequested, setCodeRequested] = useState(Boolean(initialOtpId));
  const [otpKey, setOtpKey] = useState(0);
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState(
    initialOtpId ? `Verification code sent to ${initialPhone}` : "",
  );
  const [cooldown, setCooldown] = useState(initialOtpId ? RESEND_COOLDOWN_SECONDS : 0);
  const requestInProgress = useRef(false);
  const initialSendStarted = useRef(false);

  const router = useRouter();
  const dispatch = useDispatch();
  const colorScheme = useColorScheme();
  const theme = Colors[colorScheme ?? "light"];

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown((seconds) => Math.max(0, seconds - 1)), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  const sendVerification = useCallback(async (targetPhone: string) => {
    if (requestInProgress.current) return false;

    let formattedPhone: string;
    try {
      formattedPhone = toE164(targetPhone);
      if (!/^\+234\d{10}$/.test(formattedPhone)) {
        throw new Error("invalid phone");
      }
    } catch {
      setError("Enter a valid Nigerian phone number, such as 08012345678.");
      return false;
    }

    requestInProgress.current = true;
    setSending(true);
    setError("");
    setMessage("");
    try {
      const response = await authService.sendPhoneOtp(formattedPhone);
      if (!response?.otp_id) {
        throw new Error("The verification service did not return an OTP reference. Please try again.");
      }

      setPhone(formattedPhone);
      setPhoneDraft(formattedPhone);
      setOtpId(response.otp_id);
      setCode("");
      setOtpKey((key) => key + 1);
      setCodeRequested(true);
      setMessage(`Verification code sent to ${formattedPhone}`);
      setCooldown(RESEND_COOLDOWN_SECONDS);
      setEditingPhone(false);
      return true;
    } catch (sendError) {
      setError(getApiErrorMessage(sendError, "Could not send a verification code. Please try again."));
      const status = (sendError as { response?: { status?: number } } | null)?.response?.status;
      if (status === 429) setCooldown(getRetryAfterSeconds(sendError));
      return false;
    } finally {
      requestInProgress.current = false;
      setSending(false);
    }
  }, []);

  useEffect(() => {
    if (initialSendStarted.current || initialOtpId || !initialPhone) return;
    initialSendStarted.current = true;
    void sendVerification(initialPhone);
  }, [initialOtpId, initialPhone, sendVerification]);

  const confirmCode = async () => {
    if (!codeRequested || !otpId) {
      setError("Request a verification code before continuing.");
      return;
    }
    if (code.length !== 6) {
      setError("Please enter the 6-digit code.");
      return;
    }

    setLoading(true);
    setError("");
    try {
      const currentUser = auth.currentUser;
      if (!currentUser) {
        throw new Error("Your sign-in session has expired. Sign in again.");
      }

      const idToken = await currentUser.getIdToken(true);
      const profile = await authService.verifyPhone(
        { phone, otp_id: otpId, code },
        idToken,
      );
      const verifiedUser = {
        ...user,
        ...profile,
        id: profile?.id ?? user?.id ?? 0,
        uid: profile?.uid || user?.uid || currentUser.uid,
        email: profile?.email || user?.email || currentUser.email || "",
        phone: profile?.phone || phone,
        role: profile?.role || user?.role || getParam(params.role) || "patient",
        profession:
          profile?.profession ||
          profile?.doc_profile?.profession ||
          user?.profession ||
          user?.doc_profile?.profession ||
          getParam(params.profession) ||
          "",
        firstname: profile?.firstname || user?.firstname,
        lastname: profile?.lastname || user?.lastname,
      };
      dispatch(loginSuccess({ user: verifiedUser, token: idToken }));

      const destination = getAuthDestination(verifiedUser);
      if (destination === "/(tabs)") {
        router.replace(destination);
      } else {
        router.replace({
          pathname: destination,
          params: { ...params, phone: verifiedUser.phone },
        });
      }
    } catch (verifyError) {
      setError(getApiErrorMessage(verifyError, "Phone verification failed. Please try again."));
      const status = (verifyError as { response?: { status?: number } } | null)?.response?.status;
      if (status === 400) {
        setCode("");
        setOtpKey((key) => key + 1);
      }
    } finally {
      setLoading(false);
    }
  };

  const savePhoneAndResend = async () => {
    const normalizedPhone = phoneDraft.trim();
    if (!normalizedPhone) {
      setError("Enter a phone number.");
      return;
    }
    if (toE164(normalizedPhone) === phone) {
      setEditingPhone(false);
      return;
    }
    await sendVerification(normalizedPhone);
  };

  const canResend = cooldown === 0 && !sending && !loading;

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: theme.background }]}>
      <View style={styles.screen}>
        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.header}>
            <Text variant="headlineMedium" style={[styles.title, { color: theme.text }]}>
              Verify Phone
            </Text>
          </View>

          {editingPhone ? (
            <View style={styles.phoneEdit}>
              <OutlinedField
                label="Phone number"
                icon="call-outline"
                value={phoneDraft}
                onChangeText={setPhoneDraft}
                keyboardType="phone-pad"
                autoComplete="tel"
              />
              <View style={styles.editActions}>
                {phone ? (
                  <Button mode="text" onPress={() => { setPhoneDraft(phone); setEditingPhone(false); }}>
                    Cancel
                  </Button>
                ) : null}
                <Button
                  mode="contained"
                  onPress={savePhoneAndResend}
                  loading={sending}
                  disabled={sending || loading || !phoneDraft.trim()}
                >
                  Send Code
                </Button>
              </View>
            </View>
          ) : (
            <View style={styles.phoneDetails}>
              <Text style={[styles.subtitle, { color: theme.icon }]}>
                {codeRequested
                  ? `Enter the 6-digit code sent to ${phone}`
                  : sending
                    ? `Sending a verification code to ${phone}...`
                    : `Request a verification code for ${phone}.`}
              </Text>
              <Pressable
                accessibilityRole="button"
                onPress={() => { setError(""); setPhoneDraft(phone); setEditingPhone(true); }}
                style={({ pressed }) => [
                  styles.changePhoneButton,
                  { backgroundColor: theme.accent },
                  pressed && styles.pressed,
                ]}
                hitSlop={8}
              >
                <Text style={[styles.changePrompt, { color: theme.muted }]}>Wrong number? </Text>
                <Text style={[styles.changeLink, { color: theme.primary }]}>Change</Text>
              </Pressable>
            </View>
          )}

          <View style={styles.otpContainer}>
            <OtpInput
              key={otpKey}
              numberOfDigits={6}
              onTextChange={setCode}
              focusColor={theme.tint}
              theme={{
                pinCodeContainerStyle: { backgroundColor: theme.background, borderColor: theme.icon },
                pinCodeTextStyle: { color: theme.text },
              }}
            />
          </View>

          {error ? <HelperText type="error">{error}</HelperText> : null}
          {message ? (
            <HelperText type="info" style={[styles.message, { color: theme.success }]}>
              {message}
            </HelperText>
          ) : null}

          <Button
            mode="contained"
            onPress={confirmCode}
            loading={loading}
            disabled={loading || sending || editingPhone || !codeRequested || code.length !== 6}
            style={styles.button}
          >
            Verify & Continue
          </Button>

          <Button
            mode="text"
            onPress={() => void sendVerification(phone)}
            disabled={!canResend || editingPhone || !phone}
            style={styles.resendButton}
          >
            {sending
              ? "Sending Code..."
              : cooldown > 0
                ? `Resend Code in 0:${String(cooldown).padStart(2, "0")}`
                : "Resend Code"}
          </Button>
        </ScrollView>
        <View style={[styles.footer, { borderTopColor: theme.border, backgroundColor: theme.card }]}>
          <Text style={[styles.footerHint, { color: theme.icon }]}>
            You can sign back in and continue later
          </Text>
          <AuthSignOutButton />
        </View>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  screen: { flex: 1 },
  scroll: { flex: 1 },
  content: { flexGrow: 1, padding: 24, justifyContent: "center" },
  title: { fontWeight: "bold", marginBottom: 12, textAlign: "center" },
  header: { alignItems: "center", marginBottom: 12 },
  subtitle: { textAlign: "center", marginBottom: 12, lineHeight: 22 },
  phoneDetails: { alignItems: "center", marginBottom: 22 },
  changePhoneButton: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 16,
  },
  changePrompt: { fontSize: 12, fontWeight: "500" },
  changeLink: { fontSize: 12, fontWeight: "700" },
  pressed: { opacity: 0.72 },
  phoneEdit: { marginBottom: 18 },
  editActions: { flexDirection: "row", justifyContent: "flex-end", alignItems: "center", gap: 8 },
  otpContainer: { marginBottom: 24 },
  message: {},
  button: { marginTop: 16, paddingVertical: 6 },
  resendButton: { marginTop: 8 },
  footer: {
    minHeight: 72,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  footerHint: { flex: 1, fontSize: 12, lineHeight: 17 },
});
