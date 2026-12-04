const googleSignInPlugin = "@react-native-google-signin/google-signin";
const appleSignInPlugin = "expo-apple-authentication";
const appleSignInEnabled = process.env.ENABLE_APPLE_SIGN_IN !== "false";
const iosClientId = process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID;
const iosUrlScheme =
  process.env.EXPO_PUBLIC_GOOGLE_IOS_URL_SCHEME ||
  (iosClientId?.endsWith(".apps.googleusercontent.com")
    ? `com.googleusercontent.apps.${iosClientId.slice(0, -".apps.googleusercontent.com".length)}`
    : undefined);

module.exports = ({ config }) => ({
  ...config,
  plugins: (config.plugins ?? [])
    .filter((plugin) => {
      const [name] = Array.isArray(plugin) ? plugin : [plugin];
      return name !== appleSignInPlugin || appleSignInEnabled;
    })
    .map((plugin) => {
      const [name] = Array.isArray(plugin) ? plugin : [plugin];
      return name === googleSignInPlugin && iosUrlScheme
        ? [googleSignInPlugin, { iosUrlScheme }]
        : plugin;
    })
    .concat([
      ["./plugins/withAppleSignInEntitlement", { enabled: appleSignInEnabled }],
    ]),
  extra: {
    ...config.extra,
    appleSignInEnabled,
  },
});
