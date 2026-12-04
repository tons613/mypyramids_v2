import {
  GoogleSignin,
  statusCodes,
} from "@react-native-google-signin/google-signin";
import * as AppleAuthentication from "expo-apple-authentication";
import * as Crypto from "expo-crypto";
import {
  GoogleAuthProvider,
  OAuthProvider,
  signInWithCredential,
  type UserCredential,
} from "firebase/auth";
import { Platform } from "react-native";

import { auth } from "@/config/firebase";
import getEnvVars from "@/constants/config";

export type SocialSignInResult = {
  credential: UserCredential;
  displayName?: {
    givenName?: string | null;
    familyName?: string | null;
  };
};

/** Raised for setup problems we can name precisely, instead of raw SDK errors. */
export class SocialAuthError extends Error {
  readonly cancelled: boolean;

  constructor(message: string, cancelled = false) {
    super(message);
    this.name = "SocialAuthError";
    this.cancelled = cancelled;
  }
}

let googleConfigured = false;

function configureGoogle() {
  if (googleConfigured) return;

  const { googleWebClientId, googleIosClientId } = getEnvVars();
  if (!googleWebClientId) {
    throw new SocialAuthError(
      "Google sign-in needs EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID. Add it to .env.local or your EAS environment, then restart or rebuild the app.",
    );
  }
  if (Platform.OS === "ios" && !googleIosClientId) {
    throw new SocialAuthError(
      "Google sign-in on iOS also needs EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID. Add it to .env.local or your EAS environment, then rebuild the iOS app.",
    );
  }

  GoogleSignin.configure({
    webClientId: googleWebClientId,
    iosClientId: Platform.OS === "ios" ? googleIosClientId : undefined,
  });
  googleConfigured = true;
}

export async function signInWithGoogle(): Promise<SocialSignInResult> {
  configureGoogle();

  if (Platform.OS === "android") {
    await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
  }

  const response = await GoogleSignin.signIn();
  if (response.type !== "success") {
    throw new SocialAuthError("Google sign-in was cancelled.", true);
  }

  const idToken = response.data.idToken;
  if (!idToken) {
    throw new SocialAuthError(
      "Google did not return an ID token. Check the OAuth client configuration.",
    );
  }

  const credential = await signInWithCredential(
    auth,
    GoogleAuthProvider.credential(idToken),
  );
  return { credential };
}

export async function isAppleSignInAvailable(): Promise<boolean> {
  if (Platform.OS !== "ios") return false;
  return AppleAuthentication.isAvailableAsync().catch(() => false);
}

export async function signInWithApple(): Promise<SocialSignInResult> {
  const rawNonce = Crypto.randomUUID();
  const hashedNonce = await Crypto.digestStringAsync(
    Crypto.CryptoDigestAlgorithm.SHA256,
    rawNonce,
  );
  const appleCredential = await AppleAuthentication.signInAsync({
    requestedScopes: [
      AppleAuthentication.AppleAuthenticationScope.FULL_NAME,
      AppleAuthentication.AppleAuthenticationScope.EMAIL,
    ],
    nonce: hashedNonce,
  });

  if (!appleCredential.identityToken) {
    throw new SocialAuthError("Apple did not return an identity token.");
  }

  const credential = await signInWithCredential(
    auth,
    new OAuthProvider("apple.com").credential({
      idToken: appleCredential.identityToken,
      rawNonce,
    }),
  );

  return {
    credential,
    displayName: appleCredential.fullName
      ? {
          givenName: appleCredential.fullName.givenName,
          familyName: appleCredential.fullName.familyName,
        }
      : undefined,
  };
}

export function isSocialAuthCancellation(error: unknown): boolean {
  if (error instanceof SocialAuthError) return error.cancelled;

  const code = (error as { code?: string } | null)?.code;
  return (
    code === statusCodes.SIGN_IN_CANCELLED ||
    code === "ERR_REQUEST_CANCELED" ||
    code === "ERR_CANCELED"
  );
}

export function getSocialAuthErrorMessage(error: unknown): string {
  const code = (error as { code?: string } | null)?.code;

  switch (code) {
    case statusCodes.IN_PROGRESS:
      return "A sign-in is already in progress.";
    case statusCodes.PLAY_SERVICES_NOT_AVAILABLE:
      return "Google Play Services is unavailable or out of date on this device.";
    case statusCodes.NULL_PRESENTER:
      return "Google sign-in could not open. Please try again.";
    case "auth/account-exists-with-different-credential":
      return "An account with this email already exists. Sign in with the method you used to create it.";
    case "auth/operation-not-allowed":
      return "This sign-in method is not enabled for the app yet.";
    case "auth/network-request-failed":
      return "Could not reach the authentication service. Check your connection and try again.";
    case "auth/user-disabled":
      return "This account has been disabled. Please contact support.";
    default:
      break;
  }

  if (error instanceof SocialAuthError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return "Social sign-in failed. Please try again.";
}
