import { PH_BOUNDS, isRiversAddressObject, isWithinPortHarcourtRadius } from "@/utils/portHarcourtValidator";

const AUTOCOMPLETE_URL = "https://places.googleapis.com/v1/places:autocomplete";
const PLACES_URL = "https://places.googleapis.com/v1/places";
const GOOGLE_API_KEY = process.env.EXPO_PUBLIC_GOOGLE_MAPS_API_KEY;

export interface PlaceSuggestion {
  placeId: string;
  description: string;
}

export interface SelectedPlace {
  formattedAddress: string;
  latitude: number;
  longitude: number;
}

type GooglePlaceSuggestion = {
  placePrediction?: {
    placeId?: string;
    text?: { text?: string };
  };
};

type GooglePlacesResponse = {
  suggestions?: GooglePlaceSuggestion[];
};

type GooglePlaceDetails = {
  formattedAddress?: string;
  location?: { latitude?: number; longitude?: number };
  addressComponents?: {
    longText?: string;
    shortText?: string;
    types?: string[];
  }[];
};

function getApiKey(): string {
  if (!GOOGLE_API_KEY) {
    throw new Error("Address search is not configured. You can enter your address manually.");
  }
  return GOOGLE_API_KEY;
}

async function fetchPlaces<T>(url: string, init: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, init);
  } catch {
    throw new Error("Address search is unavailable. Check your connection or enter your address manually.");
  }

  if (!response.ok) {
    throw new Error("Address search is temporarily unavailable. Enter your address manually or try again.");
  }

  try {
    return (await response.json()) as T;
  } catch {
    throw new Error("Address search returned an invalid response. Please enter your address manually.");
  }
}

export async function searchPortHarcourtPlaces(query: string): Promise<PlaceSuggestion[]> {
  if (query.trim().length < 3) return [];

  const data = await fetchPlaces<GooglePlacesResponse>(AUTOCOMPLETE_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": getApiKey(),
      "X-Goog-FieldMask": "suggestions.placePrediction.placeId,suggestions.placePrediction.text",
    },
    body: JSON.stringify({
      input: query.trim(),
      includedRegionCodes: ["ng"],
      locationRestriction: {
        rectangle: {
          low: PH_BOUNDS.low,
          high: PH_BOUNDS.high,
        },
      },
    }),
  });

  return (data.suggestions ?? []).flatMap((item) => {
    const prediction = item.placePrediction;
    if (!prediction?.placeId || !prediction.text?.text) return [];
    return [{ placeId: prediction.placeId, description: prediction.text.text }];
  });
}

export async function getPortHarcourtPlace(placeId: string): Promise<SelectedPlace> {
  const key = getApiKey();
  const data = await fetchPlaces<GooglePlaceDetails>(
    `${PLACES_URL}/${encodeURIComponent(placeId)}`,
    {
      headers: {
        "X-Goog-Api-Key": key,
        "X-Goog-FieldMask": "formattedAddress,location,addressComponents",
      },
    },
  );

  const latitude = data.location?.latitude;
  const longitude = data.location?.longitude;
  if (
    typeof latitude !== "number" ||
    typeof longitude !== "number" ||
    !isWithinPortHarcourtRadius(latitude, longitude)
  ) {
    throw new Error("That address is outside our current home-collection area.");
  }

  const state = data.addressComponents?.find((component) =>
    component.types?.includes("administrative_area_level_1"),
  );
  if (state && !isRiversAddressObject({ region: state.longText ?? state.shortText })) {
    throw new Error("Home collection is currently available only in Port Harcourt and nearby areas in Rivers State.");
  }

  if (!data.formattedAddress) {
    throw new Error("We could not confirm that address. Please choose another suggestion.");
  }

  return { formattedAddress: data.formattedAddress, latitude, longitude };
}
