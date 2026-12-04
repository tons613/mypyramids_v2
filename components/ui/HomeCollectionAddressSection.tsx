import { Colors } from "@/constants/theme";
import { useColorScheme } from "@/hooks/use-color-scheme";
import {
  MAX_SERVICE_RADIUS_KM,
  isRiversAddressObject,
  isWithinPortHarcourtRadius,
} from "@/utils/portHarcourtValidator";
import { Ionicons } from "@expo/vector-icons";
import * as Location from "expo-location";
import React, { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, TextInput, View } from "react-native";
import { Text } from "react-native-paper";
import { getPortHarcourtPlace, searchPortHarcourtPlaces, type PlaceSuggestion } from "@/services/placesSearch";

export type AddressConfirmation = "unverified" | "verified" | "manual";

type Props = {
  address: string;
  setAddress: (value: string) => void;
  landmark: string;
  setLandmark: (value: string) => void;
  confirmation: AddressConfirmation;
  setConfirmation: (value: AddressConfirmation) => void;
  onFieldChange: () => void;
  hasError: boolean;
};

export function HomeCollectionAddressSection({
  address,
  setAddress,
  landmark,
  setLandmark,
  confirmation,
  setConfirmation,
  onFieldChange,
  hasError,
}: Props) {
  const colorScheme = useColorScheme();
  const colors = Colors[colorScheme ?? "light"];
  const [suggestions, setSuggestions] = useState<PlaceSuggestion[]>([]);
  const [searching, setSearching] = useState(false);
  const [loadingLocation, setLoadingLocation] = useState(false);
  const [selectingPlace, setSelectingPlace] = useState(false);
  const [locationError, setLocationError] = useState("");

  useEffect(() => {
    if (confirmation === "verified" || address.trim().length < 3) return;

    let active = true;
    const timer = setTimeout(() => {
      setSearching(true);
      void searchPortHarcourtPlaces(address)
        .then((results) => {
          if (active) setSuggestions(results);
        })
        .catch((error: unknown) => {
          if (active) {
            setSuggestions([]);
            setLocationError(
              error instanceof Error ? error.message : "Address search is temporarily unavailable.",
            );
          }
        })
        .finally(() => {
          if (active) setSearching(false);
        });
    }, 350);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [address, confirmation]);

  const handleAddressChange = (value: string) => {
    setAddress(value);
    setConfirmation("unverified");
    setLocationError("");
    setSuggestions([]);
    setSearching(false);
    onFieldChange();
  };

  const handleSelectSuggestion = async (item: PlaceSuggestion) => {
    setSelectingPlace(true);
    setLocationError("");
    setSuggestions([]);
    setSearching(false);
    try {
      const place = await getPortHarcourtPlace(item.placeId);
      setAddress(place.formattedAddress);
      setConfirmation("verified");
      onFieldChange();
    } catch (error) {
      setConfirmation("unverified");
      setLocationError(
        error instanceof Error ? error.message : "Could not verify that address. Please try another.",
      );
      onFieldChange();
    } finally {
      setSelectingPlace(false);
    }
  };

  const handleUseCurrentLocation = async () => {
    setLoadingLocation(true);
    setLocationError("");
    setSuggestions([]);
    setSearching(false);

    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== "granted") {
        setLocationError("Allow location access to check your location, or enter your address manually.");
        return;
      }

      const position = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
      });
      const { latitude, longitude } = position.coords;

      if (!isWithinPortHarcourtRadius(latitude, longitude)) {
        setConfirmation("unverified");
        setLocationError(
          `Your current location is outside our ${MAX_SERVICE_RADIUS_KM} km home-collection area around Port Harcourt.`,
        );
        return;
      }

      const [geo] = await Location.reverseGeocodeAsync({ latitude, longitude });
      if (!geo || !isRiversAddressObject({ region: geo.region })) {
        setConfirmation("unverified");
        setLocationError("We could not confirm this as a Rivers State address. Please enter it manually.");
        return;
      }

      const formattedAddress = [
        geo.streetNumber,
        geo.street,
        geo.district || geo.subregion,
        geo.city || "Port Harcourt",
      ]
        .filter(Boolean)
        .join(", ");
      if (!formattedAddress) {
        setConfirmation("unverified");
        setLocationError("We could not find a readable address for your location. Please enter it manually.");
        return;
      }

      setAddress(formattedAddress);
      setConfirmation("verified");
      onFieldChange();
    } catch {
      setLocationError("Could not fetch your current location. Please try again or enter your address manually.");
    } finally {
      setLoadingLocation(false);
    }
  };

  return (
    <View>
      <View style={styles.labelRow}>
        <Text style={[styles.label, { color: colors.navy }]}>Home collection address *</Text>
        <Pressable
          accessibilityRole="button"
          disabled={loadingLocation || selectingPlace}
          onPress={() => void handleUseCurrentLocation()}
          style={styles.locationButton}
        >
          {loadingLocation ? (
            <ActivityIndicator size="small" color={colors.primary} />
          ) : (
            <>
              <Ionicons name="locate-outline" size={15} color={colors.primary} />
              <Text style={[styles.locationButtonText, { color: colors.primary }]}>Use my location</Text>
            </>
          )}
        </Pressable>
      </View>
      <Text style={[styles.helper, { color: colors.muted }]}>
        Home collection is available within {MAX_SERVICE_RADIUS_KM} km of Port Harcourt.
      </Text>
      <TextInput
        accessibilityLabel="Collection address"
        editable={!selectingPlace}
        value={address}
        onChangeText={handleAddressChange}
        placeholder="Search house number, street or area"
        placeholderTextColor={colors.muted}
        autoCorrect={false}
        style={[
          styles.input,
          {
            color: colors.navy,
            backgroundColor: colors.lavender,
            borderColor:
              hasError && (!address.trim() || confirmation === "unverified")
                ? colors.error
                : colors.border,
          },
        ]}
      />

      {searching || selectingPlace ? (
        <View style={styles.statusRow}>
          <ActivityIndicator size="small" color={colors.primary} />
          <Text style={[styles.statusText, { color: colors.muted }]}>
            {selectingPlace ? "Checking service availability…" : "Searching addresses…"}
          </Text>
        </View>
      ) : null}
      {suggestions.length > 0 ? (
        <View style={[styles.suggestions, { backgroundColor: colors.card, borderColor: colors.border }]}>
          {suggestions.slice(0, 5).map((item) => (
            <Pressable
              key={item.placeId}
              accessibilityRole="button"
              onPress={() => void handleSelectSuggestion(item)}
              style={[styles.suggestion, { borderBottomColor: colors.border }]}
            >
              <Ionicons name="location-outline" size={17} color={colors.primary} />
              <Text style={[styles.suggestionText, { color: colors.navy }]}>{item.description}</Text>
            </Pressable>
          ))}
          <Text style={[styles.googleAttribution, { color: colors.muted }]}>Powered by Google</Text>
        </View>
      ) : null}

      {confirmation === "verified" ? (
        <View style={styles.statusRow}>
          <Ionicons name="checkmark-circle" size={16} color={colors.primary} />
          <Text style={[styles.statusText, { color: colors.primary }]}>
            Location checked within the home-collection area.
          </Text>
        </View>
      ) : address.trim().length > 0 ? (
        <Pressable
          accessibilityRole="checkbox"
          accessibilityState={{ checked: confirmation === "manual" }}
          onPress={() => {
            setConfirmation(confirmation === "manual" ? "unverified" : "manual");
            setLocationError("");
            onFieldChange();
          }}
          style={styles.confirmation}
        >
          <Ionicons
            name={confirmation === "manual" ? "checkbox" : "square-outline"}
            size={20}
            color={confirmation === "manual" ? colors.primary : colors.muted}
          />
          <Text style={[styles.confirmationText, { color: colors.muted }]}>
            I confirm this address is within Port Harcourt or its nearby service area.
          </Text>
        </Pressable>
      ) : null}

      {locationError ? <Text style={[styles.error, { color: colors.error }]}>{locationError}</Text> : null}
      {hasError && !address.trim() ? (
        <Text style={[styles.error, { color: colors.error }]}>Enter a home-collection address.</Text>
      ) : null}
      {hasError && address.trim() && confirmation === "unverified" && !locationError ? (
        <Text style={[styles.error, { color: colors.error }]}>
          Select an address checked within the service area, or confirm the typed address manually.
        </Text>
      ) : null}

      <Text style={[styles.label, styles.landmarkLabel, { color: colors.navy }]}>Nearest landmark *</Text>
      <TextInput
        accessibilityLabel="Nearest landmark"
        value={landmark}
        onChangeText={(value) => {
          setLandmark(value);
          setLocationError("");
          onFieldChange();
        }}
        placeholder="e.g. near a junction, shop or landmark"
        placeholderTextColor={colors.muted}
        style={[
          styles.input,
          {
            color: colors.navy,
            backgroundColor: colors.lavender,
            borderColor: hasError && !landmark.trim() ? colors.error : colors.border,
          },
        ]}
      />
      {hasError && !landmark.trim() ? (
        <Text style={[styles.error, { color: colors.error }]}>Add the nearest landmark.</Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  labelRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  label: { fontSize: 12, fontWeight: "800" },
  helper: { marginTop: 4, marginBottom: 9, fontSize: 11, lineHeight: 16 },
  locationButton: { minHeight: 32, flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 4 },
  locationButtonText: { fontSize: 11, fontWeight: "700" },
  input: { minHeight: 48, paddingHorizontal: 12, paddingVertical: 11, borderWidth: 1, borderRadius: 12, fontSize: 12 },
  statusRow: { flexDirection: "row", alignItems: "center", gap: 7, marginTop: 8 },
  statusText: { flex: 1, fontSize: 11, lineHeight: 16 },
  suggestions: { marginTop: 6, overflow: "hidden", borderWidth: 1, borderRadius: 12 },
  suggestion: { minHeight: 42, flexDirection: "row", alignItems: "center", gap: 9, paddingHorizontal: 11, paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth },
  suggestionText: { flex: 1, fontSize: 12, lineHeight: 17 },
  googleAttribution: { alignSelf: "flex-end", paddingHorizontal: 10, paddingVertical: 6, fontSize: 9, fontWeight: "600" },
  confirmation: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 10 },
  confirmationText: { flex: 1, fontSize: 11, lineHeight: 16 },
  error: { marginTop: 7, fontSize: 11, lineHeight: 16 },
  landmarkLabel: { marginTop: 13, marginBottom: 7 },
});
