// Turn a plain-language request ("quick japanese lunch", "date night, not too
// pricey") into structured intent using Gemini. Always degrades gracefully:
// if Gemini is unavailable or the text is empty, we fall back to using the raw
// text as the search query with no extra constraints.

const RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    searchQuery: { type: 'string', description: 'Concise Places text query, e.g. "japanese restaurant" or "specialty coffee". Empty if no food preference expressed.' },
    cuisines: { type: 'array', items: { type: 'string' }, description: 'Cuisines or food types named, lowercase singular, e.g. ["japanese"], ["coffee","pastry"].' },
    foodKeywords: { type: 'array', items: { type: 'string' }, description: 'Specific dishes or descriptors, lowercase, e.g. ["ramen"], ["natural wine"].' },
    occasion: { type: 'string', enum: ['quick', 'date', 'family', 'group', 'solo', 'work', 'coffee', 'drinks', 'treat', 'unknown'], description: 'Best-fit occasion.' },
    priceMax: { type: 'integer', description: '1=cheap to 4=very expensive. 0 if not mentioned.' },
    wantsCheap: { type: 'boolean' },
    wantsHighEnd: { type: 'boolean' },
    wantsOpenNow: { type: 'boolean', description: 'True if they imply they want to go now (e.g. "lunch", "right now", "tonight").' },
  },
  required: ['searchQuery', 'cuisines', 'foodKeywords', 'occasion', 'priceMax', 'wantsCheap', 'wantsHighEnd', 'wantsOpenNow'],
}

function emptyIntent(rawText) {
  const t = (rawText || '').trim()
  return {
    searchQuery: t,
    cuisines: [],
    foodKeywords: [],
    occasion: 'unknown',
    priceMax: 0,
    wantsCheap: false,
    wantsHighEnd: false,
    wantsOpenNow: false,
    explanation: t ? `Searching for "${t}".` : 'Showing the best places near you.',
  }
}

export async function parseIntent(rawText, env) {
  const text = (rawText || '').trim()
  if (!text) return emptyIntent('')

  const apiKey = env.GEMINI_API_KEY
  const model = env.GEMINI_MODEL || 'gemini-3.1-flash-lite'
  if (!apiKey) return emptyIntent(text)

  const prompt = `You parse a diner's request into structured search intent for a "where to eat" tool.
Today the user typed: "${text}"
Extract their intent. Be literal — only set a field if the text actually implies it.
- searchQuery: a short Google Places query capturing the food/vibe (cuisine + key descriptor). If they only described an occasion with no food type, infer a sensible query (e.g. "date night" -> "restaurant", "good coffee" -> "coffee shop").
- wantsOpenNow: true for meal-time or time words (lunch, dinner, tonight, now, breakfast); false otherwise.
- priceMax: 1 cheap, 2 moderate, 3 pricey, 4 splurge; 0 if unmentioned. Set wantsCheap for "cheap"/"budget"; wantsHighEnd for "fancy"/"nice"/"splurge"/"date".`

  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            responseMimeType: 'application/json',
            responseSchema: RESPONSE_SCHEMA,
            temperature: 0,
          },
        }),
      }
    )
    if (!res.ok) return emptyIntent(text)
    const data = await res.json()
    const jsonText = data.candidates?.[0]?.content?.parts?.[0]?.text
    if (!jsonText) return emptyIntent(text)
    const parsed = JSON.parse(jsonText)

    const intent = {
      searchQuery: (parsed.searchQuery || text).trim() || text,
      cuisines: Array.isArray(parsed.cuisines) ? parsed.cuisines.filter(Boolean) : [],
      foodKeywords: Array.isArray(parsed.foodKeywords) ? parsed.foodKeywords.filter(Boolean) : [],
      occasion: parsed.occasion || 'unknown',
      priceMax: Number.isInteger(parsed.priceMax) ? parsed.priceMax : 0,
      wantsCheap: !!parsed.wantsCheap,
      wantsHighEnd: !!parsed.wantsHighEnd,
      wantsOpenNow: !!parsed.wantsOpenNow,
    }
    intent.explanation = describeIntent(intent)
    return intent
  } catch {
    return emptyIntent(text)
  }
}

// ---- Relevance gate ----------------------------------------------------
// After we fetch candidates, decide which ones actually serve what the diner
// asked for. Google's text search is fuzzy ("fish and chips" can surface a
// kebab shop), so we ask Gemini to judge each candidate. Returns a Map of
// index -> relevance (2 clearly serves it, 1 plausibly, 0 not), or null if the
// judgement is unavailable (in which case the caller shows everything).

const RELEVANCE_SCHEMA = {
  type: 'object',
  properties: {
    verdicts: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          index: { type: 'integer' },
          relevance: { type: 'integer', description: '2 = clearly serves it, 1 = plausibly, 0 = does not' },
        },
        required: ['index', 'relevance'],
      },
    },
  },
  required: ['verdicts'],
}

export async function assessRelevance(rawQuery, places, env) {
  const query = (rawQuery || '').trim()
  if (!query || !places.length) return null

  const apiKey = env.GEMINI_API_KEY
  const model = env.GEMINI_MODEL || 'gemini-3.1-flash-lite'
  if (!apiKey) return null

  const lines = places
    .map((p, i) => {
      const name = p.displayName?.text || 'Unnamed'
      const type = p.primaryTypeDisplayName?.text || p.primaryType || 'place'
      const types = (p.types || []).slice(0, 6).join(', ')
      const summary = p.editorialSummary?.text || ''
      return `${i}. ${name} — ${type}${types ? ` [${types}]` : ''}${summary ? ` — ${summary}` : ''}`
    })
    .join('\n')

  const prompt = `A diner asked for: "${query}".
For each candidate below, judge whether it actually serves / matches that request.
relevance: 2 = clearly serves it, 1 = plausibly serves it, 0 = does not serve it.
Be strict about the food type: a kebab shop does NOT serve fish and chips (0); a sushi bar does NOT serve burgers (0); a pizzeria does NOT serve ramen (0). But note local conventions: in New Zealand / Australia / the UK a generic "Takeaway" or "Takeout Restaurant" very often serves fish and chips (1–2), and a place named "Fisheries", "Seafood" or "Fish & Chips" clearly does (2). Judge from the name, type, and description.
Return a verdict for every index.
Candidates:
${lines}`

  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            responseMimeType: 'application/json',
            responseSchema: RELEVANCE_SCHEMA,
            temperature: 0,
          },
        }),
      }
    )
    if (!res.ok) return null
    const data = await res.json()
    const jsonText = data.candidates?.[0]?.content?.parts?.[0]?.text
    if (!jsonText) return null
    const parsed = JSON.parse(jsonText)
    const map = new Map()
    for (const v of parsed.verdicts || []) {
      if (Number.isInteger(v.index)) {
        const r = Number.isInteger(v.relevance) ? v.relevance : 1
        map.set(v.index, Math.max(0, Math.min(2, r)))
      }
    }
    return map.size ? map : null
  } catch {
    return null
  }
}

const OCCASION_PHRASE = {
  quick: 'for a quick bite',
  date: 'for date night',
  family: 'for the family',
  group: 'for a group',
  solo: 'for one',
  work: 'for a work meal',
  coffee: 'for coffee',
  drinks: 'for drinks',
  treat: 'for a treat',
}

function joinNatural(arr) {
  if (arr.length <= 1) return arr[0] || ''
  if (arr.length === 2) return `${arr[0]} & ${arr[1]}`
  return `${arr.slice(0, -1).join(', ')} & ${arr[arr.length - 1]}`
}

function describeIntent(intent) {
  const food = intent.cuisines.length
    ? joinNatural(intent.cuisines)
    : intent.foodKeywords.length
      ? joinNatural(intent.foodKeywords)
      : null

  const mods = []
  // Skip the occasion phrase when the food noun already says it (e.g. "coffee").
  const occasionRedundant = food && food.toLowerCase().includes(intent.occasion)
  if (intent.occasion && OCCASION_PHRASE[intent.occasion] && !occasionRedundant) {
    mods.push(OCCASION_PHRASE[intent.occasion])
  }
  if (intent.wantsCheap) mods.push('on a budget')
  // "date"/"treat" already imply something special — don't say it twice.
  if (intent.wantsHighEnd && intent.occasion !== 'date' && intent.occasion !== 'treat') mods.push('a bit special')
  if (intent.wantsOpenNow) mods.push('open now')

  const noun = food || 'a good spot'
  const tail = mods.length ? ` ${mods.join(', ')}` : ''
  return `Looking for ${noun}${tail}.`
}
