import { useState, useCallback } from 'react'

const RADII = [
  { label: 'Walk', sub: '800 m', value: 800 },
  { label: 'Quick ride', sub: '2 km', value: 2000 },
  { label: 'Short drive', sub: '5 km', value: 5000 },
  { label: 'Worth a trip', sub: '15 km', value: 15000 },
]

const EXAMPLES = [
  'quick japanese lunch',
  'date night, not too pricey',
  'good coffee and a pastry',
  'cheap but actually good',
  'somewhere worth a short drive',
]

const priceStr = (n) => (n ? '$'.repeat(n) : '')

function Bar({ row }) {
  const pct = row.max > 0 ? Math.round((row.points / row.max) * 100) : 0
  return (
    <div>
      <div className="bar-row">
        <span className="bar-label">{row.label}</span>
        <span className="bar-track">
          <span className="bar-fill" style={{ width: `${pct}%` }} />
        </span>
        <span className="bar-val">
          {row.points} / {row.max}
        </span>
      </div>
      {row.note && <div className="bar-note">{row.note}</div>}
    </div>
  )
}

function Card({ place, index }) {
  const [open, setOpen] = useState(index === 0)
  const closed = place.openNow === false
  const openNow = place.openNow === true
  return (
    <article className="card">
      <div className="card-top">
        <div className="rank">{index + 1}</div>
        <div className="card-main">
          <h3 className="name">
            {place.mapsUri ? (
              <a href={place.mapsUri} target="_blank" rel="noreferrer">
                {place.name}
              </a>
            ) : (
              place.name
            )}
          </h3>
          <div className="meta">
            {place.primaryType && <span>{place.primaryType}</span>}
            {place.rating != null && (
              <>
                <span className="dot" />
                <span className="stars">{place.rating.toFixed(1)}★</span>
                <span>({place.reviews.toLocaleString()})</span>
              </>
            )}
            {place.priceLevel ? (
              <>
                <span className="dot" />
                <span>{priceStr(place.priceLevel)}</span>
              </>
            ) : null}
            <span className="dot" />
            <span>{place.distanceText}</span>
            {openNow && <span className="badge open">Open</span>}
            {closed && <span className="badge closed">Closed</span>}
            {place.flags.includes('few-reviews') && <span className="badge warn">Few reviews</span>}
          </div>
        </div>
        <div className="score">
          <div className="score-num">{Math.round(place.score)}</div>
          <div className="score-of">/ 100</div>
        </div>
      </div>

      <p className="why">{place.why}</p>

      <div className="evidence">
        <button className={`ev-toggle ${open ? 'on' : ''}`} onClick={() => setOpen((o) => !o)}>
          <span className="caret">▶</span>
          {open ? 'Hide the evidence' : 'Show the evidence'}
        </button>
        {open && (
          <div className="bars">
            {place.breakdown.map((row) => (
              <Bar key={row.key} row={row} />
            ))}
          </div>
        )}
      </div>
    </article>
  )
}

export default function App() {
  const [address, setAddress] = useState('')
  const [coords, setCoords] = useState(null) // {lat,lng}
  const [usingGeo, setUsingGeo] = useState(false)
  const [radius, setRadius] = useState(2000)
  const [query, setQuery] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [data, setData] = useState(null)
  const [geoLabel, setGeoLabel] = useState('')

  const useMyLocation = useCallback(() => {
    setError('')
    if (!navigator.geolocation) {
      setError('This browser can’t share your location — type a place instead.')
      return
    }
    setUsingGeo(true)
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setCoords({ lat: pos.coords.latitude, lng: pos.coords.longitude })
        setAddress('')
        setGeoLabel('Using your current location')
        setUsingGeo(false)
      },
      () => {
        setError('Couldn’t get your location — type a place instead.')
        setUsingGeo(false)
      },
      { enableHighAccuracy: true, timeout: 10000 }
    )
  }, [])

  const search = useCallback(async () => {
    setError('')
    if (!coords && !address.trim()) {
      setError('Tell me where to look — use your location or type a place.')
      return
    }
    setLoading(true)
    setData(null)
    try {
      const payload = { radius, query: query.trim() }
      if (coords) {
        payload.lat = coords.lat
        payload.lng = coords.lng
      } else {
        payload.address = address.trim()
      }
      const res = await fetch('/api/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const body = await res.json()
      if (!res.ok) throw new Error(body.error || 'Something went wrong.')
      setData(body)
      if (!body.results.length) setError('No food places found there. Try a wider radius or a different request.')
    } catch (e) {
      setError(e.message || 'Search failed.')
    } finally {
      setLoading(false)
    }
  }, [coords, address, radius, query])

  const onKey = (e) => {
    if (e.key === 'Enter') search()
  }

  return (
    <div className="wrap">
      <header className="masthead">
        <p className="wordmark">Where To</p>
        <h1 className="headline">
          The nearby places you’re <em>least likely to regret</em>.
        </h1>
      </header>

      <section className="panel">
        <div className="field">
          <label className="label">Where are you?</label>
          <div className="loc-row">
            <button className={`btn ${coords ? 'active' : ''}`} onClick={useMyLocation} disabled={usingGeo}>
              {usingGeo ? 'Locating…' : coords ? '✓ Using my location' : 'Use my location'}
            </button>
            <input
              className="text-input"
              type="text"
              placeholder="…or type a suburb, address, city"
              value={address}
              onChange={(e) => {
                setAddress(e.target.value)
                if (e.target.value) {
                  setCoords(null)
                  setGeoLabel('')
                }
              }}
              onKeyDown={onKey}
            />
          </div>
          {coords && geoLabel && <p className="locnote">{geoLabel}</p>}
        </div>

        <div className="field">
          <label className="label">How far will you go?</label>
          <div className="chips">
            {RADII.map((r) => (
              <button
                key={r.value}
                className={`chip ${radius === r.value ? 'active' : ''}`}
                onClick={() => setRadius(r.value)}
              >
                {r.label}
                <small>{r.sub}</small>
              </button>
            ))}
          </div>
        </div>

        <div className="field">
          <label className="label">What do you feel like?</label>
          <div className="query-row">
            <input
              className="text-input"
              type="text"
              placeholder="e.g. quick japanese lunch"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={onKey}
            />
            <button className="btn btn-solid go" onClick={search} disabled={loading}>
              {loading ? '…' : 'Find'}
            </button>
          </div>
          <div className="examples">
            {EXAMPLES.map((ex) => (
              <button key={ex} className="ex" onClick={() => setQuery(ex)}>
                {ex}
              </button>
            ))}
          </div>
        </div>
      </section>

      {loading && (
        <div className="status">
          <div className="spinner" />
          Weighing the options nearby…
        </div>
      )}

      {error && !loading && <div className="status error">{error}</div>}

      {data && data.results.length > 0 && !loading && (
        <section>
          <div className="res-head">
            <div className="res-where">
              Near <strong>{data.center.label}</strong>
            </div>
            <div className="res-intent">{data.intent.explanation}</div>
            <div className="res-count">
              {data.count} place{data.count === 1 ? '' : 's'} ranked · scored on quality, confidence, proximity
              {data.weights.fit ? ', and fit' : ''}
            </div>
          </div>
          {data.results.map((p, i) => (
            <Card key={p.id || i} place={p} index={i} />
          ))}
          <footer>
            <strong>How the score works.</strong> Quality is each place’s star rating pulled toward a fair baseline
            when it has few reviews — so a 4.9 from six people can’t outrank a proven 4.5 from two thousand. Confidence
            rewards a deep track record. Proximity favours what’s genuinely close within your radius. Fit reflects how
            well a place matches what you asked for. Every number above is the real contribution to the total.
          </footer>
        </section>
      )}
    </div>
  )
}
