// Transparent, regret-minimizing ranking.
//
// Philosophy: surface the places you're LEAST likely to regret, and show the
// evidence. Every place gets a score out of 100 built from named signals, and
// every signal's contribution is returned so the UI can show exactly why a
// place ranks where it does. No secret sauce.

const PRICE_MAP = {
  PRICE_LEVEL_FREE: 1,
  PRICE_LEVEL_INEXPENSIVE: 1,
  PRICE_LEVEL_MODERATE: 2,
  PRICE_LEVEL_EXPENSIVE: 3,
  PRICE_LEVEL_VERY_EXPENSIVE: 4,
}

// Cuisine keyword → extra words that also signal the same cuisine.
const CUISINE_SYNONYMS = {
  japanese: ['sushi', 'ramen', 'izakaya', 'udon', 'donburi'],
  chinese: ['dim sum', 'dumpling', 'szechuan', 'cantonese', 'yum cha'],
  italian: ['pizza', 'pasta', 'trattoria', 'pizzeria'],
  mexican: ['taco', 'burrito', 'taqueria', 'cantina'],
  indian: ['curry', 'tandoori', 'biryani'],
  thai: ['pad thai', 'thai'],
  coffee: ['cafe', 'espresso', 'roaster', 'coffee'],
  burger: ['burger', 'smashburger'],
  vietnamese: ['pho', 'banh mi'],
  korean: ['bbq', 'kimchi', 'bibimbap'],
  bakery: ['bakery', 'patisserie', 'pastry', 'bread'],
}

function priceToNumber(priceLevel) {
  if (priceLevel == null) return null
  if (typeof priceLevel === 'number') return priceLevel
  return PRICE_MAP[priceLevel] ?? null
}

export function haversineMeters(a, b) {
  const R = 6371000
  const toRad = (d) => (d * Math.PI) / 180
  const dLat = toRad(b.lat - a.lat)
  const dLng = toRad(b.lng - a.lng)
  const lat1 = toRad(a.lat)
  const lat2 = toRad(b.lat)
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(h))
}

export function formatDistance(m) {
  if (m == null) return '—'
  if (m < 950) return `${Math.round(m / 10) * 10} m`
  return `${(m / 1000).toFixed(1)} km`
}

function matchesCuisine(place, intent) {
  const wanted = [...(intent.cuisines || []), ...(intent.foodKeywords || [])]
    .map((s) => s.toLowerCase().trim())
    .filter(Boolean)
  if (!wanted.length) return null // nothing requested → not applicable

  const hay = [
    place.primaryType || '',
    place.primaryTypeDisplayName?.text || '',
    place.displayName?.text || '',
    (place.types || []).join(' '),
    place.editorialSummary?.text || '',
  ]
    .join(' ')
    .toLowerCase()

  for (const w of wanted) {
    if (hay.includes(w)) return true
    const syn = CUISINE_SYNONYMS[w]
    if (syn && syn.some((s) => hay.includes(s))) return true
  }
  return false
}

// Build the weighting for the active signals, given what the user asked for.
function buildWeights(intent) {
  const hasFit =
    (intent.cuisines && intent.cuisines.length) ||
    (intent.foodKeywords && intent.foodKeywords.length) ||
    intent.priceMax ||
    intent.wantsCheap ||
    intent.wantsHighEnd ||
    (intent.occasion && intent.occasion !== 'unknown')

  const w = { quality: 42, confidence: 16, distance: 22, fit: hasFit ? 20 : 0 }

  // Quick / open-now intent → proximity and being open matter more.
  if (intent.wantsOpenNow || intent.occasion === 'quick') {
    w.distance += 8
    w.quality -= 4
    w.confidence -= 4
  }
  // Date / treat / high-end → quality matters more, distance less.
  if (intent.occasion === 'date' || intent.occasion === 'treat' || intent.wantsHighEnd) {
    w.quality += 8
    w.distance -= 8
  }
  if (intent.wantsCheap) {
    w.fit += 4
    w.quality -= 4
  }

  // Normalise to sum 100 so the headline score is always out of 100.
  const total = w.quality + w.confidence + w.distance + w.fit
  for (const k of Object.keys(w)) w[k] = (w[k] / total) * 100
  return { weights: w, hasFit }
}

function fitBreakdown(place, intent) {
  const parts = []

  const cuisineMatch = matchesCuisine(place, intent)
  if (cuisineMatch !== null) {
    parts.push({ score: cuisineMatch ? 1 : 0.2, label: cuisineMatch ? 'matches cuisine' : 'different cuisine' })
  }

  const priceNum = priceToNumber(place.priceLevel)
  if (intent.wantsCheap || intent.priceMax) {
    const target = intent.priceMax || 2
    let s
    if (priceNum == null) s = 0.6
    else if (priceNum <= target) s = 1
    else if (priceNum === target + 1) s = 0.5
    else s = 0.15
    parts.push({ score: s, label: priceNum == null ? 'price unknown' : 'price fits budget' })
  } else if (intent.wantsHighEnd) {
    let s
    if (priceNum == null) s = 0.6
    else if (priceNum >= 3) s = 1
    else if (priceNum === 2) s = 0.7
    else s = 0.4
    parts.push({ score: s, label: 'upscale enough' })
  }

  if (intent.occasion && intent.occasion !== 'unknown') {
    const types = (place.types || []).join(' ') + ' ' + (place.primaryType || '')
    const has = (...k) => k.some((x) => types.includes(x))
    let s = 1
    let label = 'suits the occasion'
    switch (intent.occasion) {
      case 'coffee':
      case 'treat':
        s = has('cafe', 'coffee', 'bakery', 'dessert', 'ice_cream') ? 1 : 0.3
        break
      case 'drinks':
        s = has('bar', 'pub', 'wine', 'brewery') ? 1 : 0.3
        break
      case 'date':
        s = has('fast_food', 'meal_takeaway', 'meal_delivery') ? 0.3 : 1
        break
      case 'quick':
        s = has('fast_food', 'meal_takeaway', 'cafe', 'coffee') ? 1 : 0.6
        break
      default:
        s = 1
    }
    parts.push({ score: s, label })
  }

  if (!parts.length) return { score: 1, note: 'no specific request' }
  const score = parts.reduce((a, p) => a + p.score, 0) / parts.length
  return { score, note: parts.map((p) => p.label).join(', ') }
}

function whyRanked({ qualityScore, conf, prox, fit, openNow, intent, adjRating, n }) {
  const bits = []
  if (qualityScore > 0.75 && conf > 0.55) bits.push('strong rating backed by lots of reviews')
  else if (qualityScore > 0.75) bits.push('excellent rating')
  else if (qualityScore > 0.55 && conf > 0.6) bits.push('reliably well-rated')
  else if (conf < 0.3) bits.push('promising but few reviews so far')

  if (prox > 0.8) bits.push('very close')
  else if (prox > 0.55) bits.push('an easy trip')

  if (fit && fit.score >= 0.9 && fit.note !== 'no specific request') bits.push('fits what you asked for')
  if (intent.wantsOpenNow && openNow) bits.push('open now')

  if (!bits.length) bits.push(`adjusted rating ${adjRating.toFixed(1)}★ from ${n} reviews`)
  const s = bits.join(', ')
  return s.charAt(0).toUpperCase() + s.slice(1) + '.'
}

export function rankPlaces(places, center, radiusMeters, intent) {
  const { weights, hasFit } = buildWeights(intent)
  const PRIOR_MEAN = 3.7
  const PRIOR_WEIGHT = 12

  const scored = places.map((place) => {
    const loc = place.location
    const distance = loc ? haversineMeters(center, { lat: loc.latitude, lng: loc.longitude }) : null
    const R = typeof place.rating === 'number' ? place.rating : null
    const n = place.userRatingCount || 0

    // Bayesian-adjusted rating: shrink toward the prior when reviews are sparse,
    // so a 4.9 with 6 reviews can't beat a 4.5 with 2,000.
    const adjRating = R == null ? PRIOR_MEAN : (PRIOR_WEIGHT * PRIOR_MEAN + n * R) / (PRIOR_WEIGHT + n)
    const qualityScore = Math.max(0, Math.min(1, (adjRating - 3.0) / 1.8))
    const conf = Math.max(0, Math.min(1, Math.log10(n + 1) / Math.log10(501)))
    const prox = distance == null ? 0.4 : Math.max(0, Math.min(1, 1 - distance / radiusMeters))
    const fit = fitBreakdown(place, intent)

    const rows = [
      {
        key: 'quality',
        label: 'Quality',
        points: +(qualityScore * weights.quality).toFixed(1),
        max: +weights.quality.toFixed(1),
        note: R == null ? 'not yet rated' : `${adjRating.toFixed(1)}★ adjusted (from ${R.toFixed(1)}★)`,
      },
      {
        key: 'confidence',
        label: 'Confidence',
        points: +(conf * weights.confidence).toFixed(1),
        max: +weights.confidence.toFixed(1),
        note: `${n.toLocaleString()} review${n === 1 ? '' : 's'}`,
      },
      {
        key: 'distance',
        label: 'Proximity',
        points: +(prox * weights.distance).toFixed(1),
        max: +weights.distance.toFixed(1),
        note: `${formatDistance(distance)} away`,
      },
    ]
    if (hasFit) {
      rows.push({
        key: 'fit',
        label: 'Fit',
        points: +(fit.score * weights.fit).toFixed(1),
        max: +weights.fit.toFixed(1),
        note: fit.note,
      })
    }

    const score = +rows.reduce((a, r) => a + r.points, 0).toFixed(1)
    const openNow = place.currentOpeningHours?.openNow
    const priceNum = priceToNumber(place.priceLevel)

    const flags = []
    if (openNow === false) flags.push('closed')
    if (openNow == null) flags.push('hours-unknown')
    if (n < 15) flags.push('few-reviews')

    return {
      id: place.id,
      name: place.displayName?.text || 'Unnamed',
      primaryType: place.primaryTypeDisplayName?.text || '',
      rating: R,
      reviews: n,
      adjustedRating: +adjRating.toFixed(2),
      priceLevel: priceNum,
      distanceMeters: distance == null ? null : Math.round(distance),
      distanceText: formatDistance(distance),
      openNow: openNow ?? null,
      address: place.formattedAddress || '',
      mapsUri: place.googleMapsUri || '',
      summary: place.editorialSummary?.text || '',
      location: loc ? { lat: loc.latitude, lng: loc.longitude } : null,
      score,
      breakdown: rows,
      flags,
      why: whyRanked({ qualityScore, conf, prox, fit, openNow, intent, adjRating, n }),
    }
  })

  // Sort: when the user wants somewhere open now, open places lead; then score.
  scored.sort((a, b) => {
    if (intent.wantsOpenNow) {
      const ao = a.openNow === false ? 0 : 1
      const bo = b.openNow === false ? 0 : 1
      if (ao !== bo) return bo - ao
    }
    return b.score - a.score
  })

  return { results: scored, weights }
}
