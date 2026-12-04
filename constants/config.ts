import Constants from "expo-constants";
import { Platform } from "react-native";

const host =
  Constants.expoConfig?.hostUri ?? Constants.expoGoConfig?.debuggerHost ?? "";

const lan = host.split(":")[0];

const devHost =
  Platform.OS === "android" && !lan ? "10.0.2.2" : lan || "127.0.0.1";

const ENV = {
  dev: {
    apiUrl: `http://${devHost}:8000`,
    // Google OAuth client IDs from the Firebase project (Authentication >
    // Sign-in method > Google > Web SDK configuration). Provide them through
    // EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID / EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID.
    googleWebClientId: process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID ?? "",
    googleIosClientId: process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID ?? "",
  },
  prod: {
    // apiUrl: "https://d80fc2f0dbf2-10172943863253630101.ngrok-free.app",
    apiUrl: "https://apiv2.pyramidsdiagnostics.com",
    googleWebClientId: process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID ?? "",
    googleIosClientId: process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID ?? "",
  },
};

const getEnvVars = (env = process.env.NODE_ENV || "development") => {
  if (env === "production") {
    return ENV.prod;
  }
  return ENV.dev;
};

export default getEnvVars;
