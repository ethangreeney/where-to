// Google Places API (New) + Geocoding client.
// All calls run server-side so the API key is never exposed to the browser.

const FIELD_MASK = [
  'places.id',
  'places.displayName',
  'places.rating',
  'places.userRatingCount',
  'places.priceLevel',
  'places.primaryType',
  'places.primaryTypeDisplayName',
  'places.types',
  'places.location',
  'places.currentOpeningHours.openNow',
  'places.formattedAddress',
  'places.googleMapsUri',
  'places.editorialSummary',
  'places.photos',
].join(',')

// A place is food if its primary type reads like an eating/drinking place.
const FOOD_HINTS = [
  'restaurant', 'cafe', 'coffee', 'bakery', 'bar', 'pub', 'food',
  'meal_', 'diner', 'bistro', 'deli', 'steak', 'pizza', 'sushi',
  'ramen', 'noodle', 'bbq', 'grill', 'brewery', 'ice_cream', 'dessert',
  'breakfast', 'brunch', 'sandwich', 'tea_house', 'wine_bar',
]
// Hard excludes — these sometimes appear in food searches but aren't places to eat.
const NON_FOOD = [
  'supermarket', 'grocery_store', 'convenience_store', 'liquor_store',
  'lodging', 'hotel', 'gas_station', 'shopping_mall', 'department_store',
  'gym', 'spa', 'tourist_attraction', 'park', 'store',
]

export function isFoodPlace(place) {
  const primary = (place.primaryType || '').toLowerCase()
  const all = (place.types || []).map((t) => t.toLowerCase())
  const looksFood = (t) => FOOD_HINTS.some((h) => t.includes(h))

  if (looksFood(primary)) return true
  // No useful primary type → fall back to the full type list.
  if (!primary && all.some(looksFood)) return true
  // Primary type is explicitly non-food and nothing else says food → drop it.
  if (NON_FOOD.includes(primary) && !all.some(looksFood)) return false
  return all.some(looksFood)
}

export async function geocode(address, apiKey) {
  const url = `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(address)}&key=${apiKey}`
  const res = await fetch(url)
  const data = await res.json()
  if (data.status !== 'OK' || !data.results?.length) {
    throw new Error(`Could not find that location (${data.status || 'no results'})`)
  }
  const r = data.results[0]
  return {
    lat: r.geometry.location.lat,
    lng: r.geometry.location.lng,
    label: r.formatted_address,
  }
}

export async function reverseGeocode(lat, lng, apiKey) {
  try {
    const url = `https://maps.googleapis.com/maps/api/geocode/json?latlng=${lat},${lng}&key=${apiKey}`
    const res = await fetch(url)
    const data = await res.json()
    if (data.status === 'OK' && data.results?.length) {
      const locality = data.results.find((r) => r.types.includes('locality') || r.types.includes('sublocality'))
      return (locality || data.results[0]).formatted_address
    }
  } catch {
    /* best-effort label only */
  }
  return null
}

async function placesRequest(endpoint, body, apiKey) {
  const res = await fetch(`https://places.googleapis.com/v1/places:${endpoint}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': apiKey,
      'X-Goog-FieldMask': FIELD_MASK,
    },
    body: JSON.stringify(body),
  })
  const data = await res.json()
  if (!res.ok) {
    throw new Error(data.error?.message || `Places ${endpoint} failed (${res.status})`)
  }
  return data.places || []
}

// Keyword search (cuisine / dish / vibe) biased to the chosen area.
export function textSearch({ query, center, radiusMeters, openNow, apiKey }) {
  return placesRequest(
    'searchText',
    {
      textQuery: query,
      maxResultCount: 20,
      ...(openNow ? { openNow: true } : {}),
      locationBias: {
        circle: {
          center: { latitude: center.lat, longitude: center.lng },
          radius: Math.min(radiusMeters, 50000),
        },
      },
    },
    apiKey
  )
}

// Plain "food near here" search, hard-restricted to the radius.
export function nearbySearch({ center, radiusMeters, apiKey }) {
  return placesRequest(
    'searchNearby',
    {
      includedTypes: ['restaurant', 'cafe', 'bakery', 'bar', 'meal_takeaway'],
      maxResultCount: 20,
      rankPreference: 'POPULARITY',
      locationRestriction: {
        circle: {
          center: { latitude: center.lat, longitude: center.lng },
          radius: Math.min(radiusMeters, 50000),
        },
      },
    },
    apiKey
  )
}
