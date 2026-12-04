const { withEntitlementsPlist } = require("@expo/config-plugins");

module.exports = function withAppleSignInEntitlement(config, { enabled }) {
  return withEntitlementsPlist(config, (config) => {
    if (enabled) {
      config.modResults["com.apple.developer.applesignin"] = ["Default"];
    } else {
      delete config.modResults["com.apple.developer.applesignin"];
    }
    return config;
  });
};
