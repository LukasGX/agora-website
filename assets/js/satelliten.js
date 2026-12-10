/* Satellitenkarte: Küstenlinien, Positionen und die Bahn des gewählten Satelliten auf einem Canvas.
   Flache Karte (Länge/Breite gleichmäßig); die Bahn erscheint als Wellenlinie.
   Bahndaten (TLE) lädt der Browser direkt von Celestrak, ersatzweise nur die ISS von
   wheretheiss.at, zuletzt aus assets/data/tle-snapshot.txt. Die Positionen rechnet satellite.js. */
(() => {
  /* Die Kopfleiste ist ausgeblendet und kommt, sobald der Zeiger an den oberen Rand wandert.
     Sie verschwindet wieder, wenn er sich deutlich davon entfernt. Ohne Maus bleibt sie sichtbar (CSS). */
  const header = document.querySelector(".site-header");
  if (header) {
    const REVEAL_ZONE = 40;
    const HIDE_MARGIN = 24;
    const setPeek = (peek) => header.classList.toggle("is-peek", peek);

    document.addEventListener("pointermove", (event) => {
      if (event.pointerType !== "mouse") return;
      if (event.clientY <= REVEAL_ZONE) {
        setPeek(true);
      } else if (
        event.clientY > header.getBoundingClientRect().bottom + HIDE_MARGIN &&
        !header.contains(document.activeElement) &&
        !document.body.classList.contains("nav-open")
      ) {
        setPeek(false);
      }
    });
    header.addEventListener("focusin", () => setPeek(true));
    header.addEventListener("focusout", (event) => {
      if (!header.contains(event.relatedTarget)) setPeek(false);
    });
  }

  const canvas = document.getElementById("sat-map");
  if (!canvas || !window.satellite) return;
  const ctx = canvas.getContext("2d");

  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const style = getComputedStyle(document.documentElement);
  const css = (name) => style.getPropertyValue(name).trim();
  const colors = {
    paper: css("--paper"),
    page: css("--page"),
    pageDeep: css("--page-deep"),
    line: css("--line"),
    soft: css("--line-soft"),
  };

  /* Beobachter: Lindau. Höhe über dem Meer in km. */
  const LINDAU = { lat: 47.5465, lon: 9.6837, height: 0.4 };
  const EARTH_RADIUS = 6371;
  const rad = (deg) => (deg * Math.PI) / 180;
  const deg = (radians) => (radians * 180) / Math.PI;

  /* Schlüssel = NORAD Nummer. Fehlt sie in den Daten, wird der Satellit übersprungen.
     freq: Sendefrequenzen (Downlink) der aktiven Sender, Stand SatNOGS DB am 03.12.2026. */
  const WANTED = [
    { id: 25544, label: "ISS", freq: ["145,800 MHz FM", "437,800 MHz FM"] },
    { id: 48274, label: "Tiangong", freq: ["145,825 MHz APRS", "437,550 MHz APRS"] },
    { id: 7530, label: "AO-07", freq: ["145,925–145,975 MHz SSB/CW", "29,400–29,500 MHz SSB/CW"] },
    { id: 24278, label: "FO-29", freq: ["435,800–435,900 MHz SSB/CW"] },
    { id: 27607, label: "SO-50", freq: ["436,795 MHz FM"] },
    { id: 39444, label: "AO-73", freq: ["145,950–145,970 MHz SSB/CW"] },
    { id: 43017, label: "AO-91", freq: ["145,960 MHz FM"] },
    { id: 43770, label: "AO-95", freq: ["145,920 MHz Telemetrie"] },
    { id: 44909, label: "RS-44", freq: ["435,610–435,670 MHz SSB/CW"] },
  ];

  const LIVE_URLS = [
    "https://celestrak.org/NORAD/elements/gp.php?GROUP=amateur&FORMAT=tle",
    "https://celestrak.org/NORAD/elements/gp.php?GROUP=stations&FORMAT=tle",
  ];
  const ISS_URL = "https://api.wheretheiss.at/v1/satellites/25544/tles";
  const SNAPSHOT_URL = "assets/data/tle-snapshot.txt";
  const CACHE_KEY = "sat-tle-v1";
  const CACHE_TTL = 2 * 60 * 60 * 1000;

  /* Symbole auf der Karte: eine SVG Datei für die ISS, eine für alle anderen Satelliten. */
  const loadIcon = (src) => {
    const image = new Image();
    image.addEventListener("load", () => draw());
    image.src = src;
    return image;
  };
  const icons = { satellite: loadIcon("assets/img/satellite.svg"), iss: loadIcon("assets/img/iss.svg") };
  const ISS_ID = 25544;

  const els = {
    list: document.getElementById("sat-list"),
    name: document.getElementById("sat-name"),
    alt: document.getElementById("sat-alt"),
    speed: document.getElementById("sat-speed"),
    pos: document.getElementById("sat-pos"),
    period: document.getElementById("sat-period"),
    lindau: document.getElementById("sat-lindau"),
    freq: document.getElementById("sat-freq"),
    status: document.getElementById("sat-status"),
  };

  const number = (value, digits = 0) =>
    value.toLocaleString("de-DE", { minimumFractionDigits: digits, maximumFractionDigits: digits });

  let land = [];
  let sats = [];
  let selected = null;
  let hits = [];
  let mouse = null;
  let hover = null;
  let view = { x0: 0, y0: 0, scale: 1, width: 0, height: 0 };

  /* ---------- Daten ---------- */

  /* TLE Text (Name, Zeile 1, Zeile 2) in eine Map NORAD Nummer -> [Zeile 1, Zeile 2]. */
  const parseTle = (text, into = new Map()) => {
    const lines = text
      .split(/\r?\n/)
      .map((line) => line.trimEnd())
      .filter(Boolean);
    for (let i = 0; i + 2 < lines.length; i += 3) {
      const id = Number.parseInt(lines[i + 1].slice(2, 7), 10);
      if (Number.isFinite(id) && lines[i + 1].startsWith("1 ") && lines[i + 2].startsWith("2 ")) {
        into.set(id, [lines[i + 1], lines[i + 2]]);
      }
    }
    return into;
  };

  const fetchWithTimeout = async (url, ms = 8000) => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), ms);
    try {
      const response = await fetch(url, { signal: controller.signal });
      if (!response.ok) throw new Error(`${url}: ${response.status}`);
      return response;
    } finally {
      window.clearTimeout(timer);
    }
  };

  const fetchJson = async (url) => {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`${url}: ${response.status}`);
    return response.json();
  };

  const readCache = () => {
    try {
      const cached = JSON.parse(localStorage.getItem(CACHE_KEY));
      return cached && typeof cached.text === "string" ? cached : null;
    } catch {
      return null;
    }
  };

  const writeCache = (text) => {
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify({ fetched: Date.now(), text }));
    } catch {
      /* Speicher gesperrt oder voll: dann eben ohne Zwischenspeicher. */
    }
  };

  /* Sofort verfügbar: Schnappschuss, darüber der Zwischenspeicher dieses Browsers. */
  const loadBase = async () => {
    const cached = readCache();
    const map = parseTle(await snapshotText());
    if (!cached) return { map, fetched: 0, mode: "snapshot", fresh: false };
    parseTle(cached.text, map);
    const fresh = Date.now() - cached.fetched < CACHE_TTL;
    return { map, fetched: cached.fetched, mode: fresh ? "live" : "cache", fresh };
  };

  /* Im Hintergrund: erst Celestrak, sonst nur die ISS von wheretheiss.at. Liefert null, wenn beides scheitert. */
  const loadLive = async (base) => {
    const map = new Map(base.map);
    const results = await Promise.allSettled(LIVE_URLS.map(async (url) => (await fetchWithTimeout(url)).text()));
    const texts = results.filter((r) => r.status === "fulfilled").map((r) => r.value);
    if (texts.some((text) => parseTle(text).size)) {
      const joined = texts.join("\n");
      parseTle(joined, map);
      writeCache(joined);
      return { map, fetched: Date.now(), mode: "live", fresh: true };
    }

    try {
      const iss = await (await fetchWithTimeout(ISS_URL)).json();
      map.set(25544, [iss.line1, iss.line2]);
      return { map, fetched: Date.now(), mode: "iss", fresh: true };
    } catch {
      return null;
    }
  };

  const snapshotText = async () => {
    try {
      return await (await fetch(SNAPSHOT_URL)).text();
    } catch {
      return "";
    }
  };

  const describeSource = (tle) => {
    const when = new Date(tle.fetched).toLocaleString("de-DE", { dateStyle: "medium", timeStyle: "short" });
    if (tle.mode === "live") return `Bahndaten von Celestrak, abgerufen am ${when}.`;
    if (tle.mode === "iss") return "Nur die ISS ist aktuell, die übrigen Bahndaten sind gespeichert. Die Positionen können abweichen.";
    if (tle.mode === "cache") return `Zwischengespeicherte Bahndaten vom ${when}. Die Positionen können abweichen.`;
    return "Gespeicherte Bahndaten. Die Positionen können abweichen.";
  };

  /* ---------- Bahnberechnung ---------- */

  const stateAt = (sat, date) => {
    const pv = satellite.propagate(sat.satrec, date);
    if (!pv.position || !pv.velocity) return null;
    const gmst = satellite.gstime(date);
    const geo = satellite.eciToGeodetic(pv.position, gmst);
    return {
      lat: satellite.degreesLat(geo.latitude),
      lon: satellite.degreesLong(geo.longitude),
      alt: geo.height,
      speed: Math.hypot(pv.velocity.x, pv.velocity.y, pv.velocity.z),
      ecf: satellite.eciToEcf(pv.position, gmst),
    };
  };

  const elevationFromLindau = (state) => {
    const observer = { latitude: rad(LINDAU.lat), longitude: rad(LINDAU.lon), height: LINDAU.height };
    return deg(satellite.ecfToLookAngles(observer, state.ecf).elevation);
  };

  /* Ein Umlauf: ein Viertel zurück, einen ganzen nach vorn. */
  const track = (sat, now) => {
    const period = sat.periodMin * 60000;
    const step = Math.max(period / 160, 20000);
    const past = [];
    const future = [];
    for (let t = -period * 0.25; t <= period; t += step) {
      const state = stateAt(sat, new Date(now.getTime() + t));
      if (!state) continue;
      (t <= 0 ? past : future).push({ lat: state.lat, lon: state.lon, time: now.getTime() + t });
    }
    /* Die Teile berühren sich, damit zwischen gestrichelt und durchgezogen keine Lücke entsteht. */
    if (past.length && future.length) past.push(future[0]);
    return { past, future };
  };

  /* Kreis, in dem der Satellit über dem Horizont steht. */
  const footprint = (state) => {
    const angle = Math.acos(EARTH_RADIUS / (EARTH_RADIUS + state.alt));
    const lat1 = rad(state.lat);
    const lon1 = rad(state.lon);
    const points = [];
    for (let bearing = 0; bearing <= 360; bearing += 4) {
      const b = rad(bearing);
      const lat2 = Math.asin(Math.sin(lat1) * Math.cos(angle) + Math.cos(lat1) * Math.sin(angle) * Math.cos(b));
      const lon2 =
        lon1 +
        Math.atan2(Math.sin(b) * Math.sin(angle) * Math.cos(lat1), Math.cos(angle) - Math.sin(lat1) * Math.sin(lat2));
      points.push({ lat: deg(lat2), lon: ((deg(lon2) + 540) % 360) - 180 });
    }
    return points;
  };

  /* ---------- Zeichnen ---------- */

  const project = (lat, lon) => [view.x0 + (lon + 180) * view.scale, view.y0 + (90 - lat) * view.scale];

  /* Linie durch Punkte; springt die Länge um mehr als 180°, beginnt ein neuer Zug. */
  const addPath = (points) => {
    let previous = null;
    for (const point of points) {
      const [x, y] = project(point.lat, point.lon);
      if (!previous || Math.abs(point.lon - previous.lon) > 180) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
      previous = point;
    }
  };

  const stroke = (points, color, width, dash = []) => {
    ctx.beginPath();
    addPath(points);
    ctx.setLineDash(dash);
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke();
  };

  const drawGrid = () => {
    ctx.beginPath();
    for (let lon = -180; lon <= 180; lon += 30) {
      const [x, y1] = project(90, lon);
      const [, y2] = project(-90, lon);
      ctx.moveTo(x, y1);
      ctx.lineTo(x, y2);
    }
    for (let lat = -90; lat <= 90; lat += 30) {
      const [x1, y] = project(lat, -180);
      const [x2] = project(lat, 180);
      ctx.moveTo(x1, y);
      ctx.lineTo(x2, y);
    }
    ctx.setLineDash([]);
    ctx.strokeStyle = colors.soft;
    ctx.lineWidth = 1;
    ctx.stroke();
  };

  const drawLand = () => {
    ctx.beginPath();
    land.forEach((ring) => addPath(ring.map(([lon, lat]) => ({ lon, lat }))));
    ctx.setLineDash([]);
    ctx.strokeStyle = colors.line;
    ctx.lineWidth = 1.25;
    ctx.lineJoin = "round";
    ctx.stroke();
  };

  const drawLindau = () => {
    const [x, y] = project(LINDAU.lat, LINDAU.lon);
    ctx.setLineDash([]);
    ctx.strokeStyle = colors.paper;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(x, y, 4, 0, Math.PI * 2);
    ctx.moveTo(x - 9, y);
    ctx.lineTo(x + 9, y);
    ctx.moveTo(x, y - 9);
    ctx.lineTo(x, y + 9);
    ctx.stroke();
    ctx.fillStyle = colors.paper;
    ctx.font = '500 12px "IBM Plex Mono", monospace';
    ctx.textBaseline = "middle";
    ctx.fillText("LINDAU", x + 12, y - 12);
  };

  /* Nächster Punkt der Bahn unter dem Mauszeiger. Zwischen zwei Stützpunkten wird die Zeit linear
     interpoliert. Nur der Teil vor dem Satelliten liegt in der Zukunft. */
  const findHover = (past, future, now) => {
    if (!mouse) return null;
    let best = null;
    let bestDistance = 14;
    [past, future].forEach((points) => {
      for (let i = 0; i + 1 < points.length; i++) {
        const a = points[i];
        const b = points[i + 1];
        if (Math.abs(a.lon - b.lon) > 180) continue;
        const [ax, ay] = project(a.lat, a.lon);
        const [bx, by] = project(b.lat, b.lon);
        const dx = bx - ax;
        const dy = by - ay;
        const length = dx * dx + dy * dy;
        const u = length ? Math.min(Math.max(((mouse.x - ax) * dx + (mouse.y - ay) * dy) / length, 0), 1) : 0;
        const x = ax + u * dx;
        const y = ay + u * dy;
        const distance = Math.hypot(mouse.x - x, mouse.y - y);
        if (distance < bestDistance) {
          bestDistance = distance;
          best = { x, y, time: a.time + u * (b.time - a.time), isPast: points === past };
        }
      }
    });
    if (best) best.delta = best.time - now.getTime();
    return best;
  };

  const relative = (delta) => {
    const seconds = Math.round(Math.abs(delta) / 1000);
    const text = seconds < 90 ? `${seconds} s` : `${Math.round(seconds / 60)} min`;
    return delta >= 0 ? `in ${text}` : `vor ${text}`;
  };

  const drawHover = () => {
    if (!hover) return;
    const clock = new Date(hover.time).toLocaleTimeString("de-DE", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    const lines = [hover.isPast ? `war hier um ${clock}` : `hier um ${clock}`, relative(hover.delta)];

    ctx.setLineDash([]);
    ctx.fillStyle = colors.paper;
    ctx.strokeStyle = colors.page;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(hover.x, hover.y, 5, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fill();

    ctx.font = '500 12px "IBM Plex Mono", monospace';
    ctx.textBaseline = "middle";
    const padding = 8;
    const lineHeight = 16;
    const width = Math.max(...lines.map((line) => ctx.measureText(line).width)) + padding * 2;
    const height = lines.length * lineHeight + padding * 2;
    /* Beschriftung rechts oberhalb, am Rand auf die andere Seite. */
    const left = hover.x + 14 + width > view.width ? hover.x - 14 - width : hover.x + 14;
    const top = hover.y - 14 - height < 0 ? hover.y + 14 : hover.y - 14 - height;

    ctx.fillStyle = colors.pageDeep;
    ctx.strokeStyle = colors.line;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(left, top, width, height, 8);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = colors.paper;
    lines.forEach((line, i) => {
      ctx.fillText(line, left + padding, top + padding + lineHeight * i + lineHeight / 2);
    });
  };

  const draw = () => {
    ctx.clearRect(0, 0, view.width, view.height);
    drawGrid();
    drawLand();
    drawLindau();
    hits = [];
    const now = new Date();

    sats.forEach((sat) => {
      sat.state = stateAt(sat, now);
    });
    const live = sats.filter((sat) => sat.state);

    /* Ausgewählter Satellit zuletzt, damit er oben liegt. */
    const ordered = [...live.filter((sat) => sat !== selected), ...live.filter((sat) => sat === selected)];

    /* Nur der gewählte Satellit zeigt seine Bahn. */
    hover = null;
    if (selected && selected.state) {
      const { past, future } = track(selected, now);
      stroke(past, colors.paper, 2, [4, 6]);
      stroke(future, colors.paper, 2.5);
      hover = findHover(past, future, now);
      ctx.globalAlpha = 0.55;
      stroke(footprint(selected.state), colors.paper, 1.5, [2, 5]);
      ctx.globalAlpha = 1;
    }

    ctx.font = '500 12px "IBM Plex Mono", monospace';
    ctx.textBaseline = "middle";
    ordered.forEach((sat) => {
      const isSelected = sat === selected;
      const [x, y] = project(sat.state.lat, sat.state.lon);
      hits.push({ sat, x, y });

      ctx.setLineDash([]);
      ctx.fillStyle = colors.paper;

      /* Nur der gewählte Satellit bekommt ein Symbol, die anderen bleiben dezente Punkte. */
      if (!isSelected) {
        ctx.globalAlpha = 0.55;
        ctx.beginPath();
        ctx.arc(x, y, 3, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillText(sat.label, x + 9, y);
        ctx.globalAlpha = 1;
        return;
      }

      const isIss = sat.id === ISS_ID;
      const icon = isIss ? icons.iss : icons.satellite;
      const width = isIss ? 64 : 40;
      const height = isIss ? width * 0.75 : width;
      if (icon.complete && icon.naturalWidth) {
        ctx.drawImage(icon, x - width / 2, y - height / 2, width, height);
      } else {
        ctx.beginPath();
        ctx.arc(x, y, 6, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillText(sat.label, x + width / 2 + 6, y);
    });

    drawHover();
    canvas.style.cursor = hover ? "pointer" : "crosshair";
  };

  /* ---------- Anzeige ---------- */

  const updateDetail = () => {
    if (!selected) return;
    const state = selected.state;
    els.name.textContent = selected.label;
    els.period.textContent = `${number(selected.periodMin, 1)} min`;
    els.freq.textContent = selected.freq.join("\n") || "–";
    if (!state) {
      [els.alt, els.speed, els.pos, els.lindau].forEach((el) => {
        el.textContent = "–";
      });
      return;
    }
    const elevation = elevationFromLindau(state);
    els.alt.textContent = `${number(state.alt)} km`;
    els.speed.textContent = `${number(state.speed, 2)} km/s`;
    els.pos.textContent =
      `${number(Math.abs(state.lat), 1)}° ${state.lat >= 0 ? "N" : "S"}, ` +
      `${number(Math.abs(state.lon), 1)}° ${state.lon >= 0 ? "O" : "W"}`;
    els.lindau.textContent =
      elevation > 0 ? `sichtbar, ${number(elevation)}° hoch` : `unter dem Horizont (${number(elevation)}°)`;
  };

  const updateChips = () => {
    sats.forEach((sat) => {
      const up = Boolean(sat.state) && elevationFromLindau(sat.state) > 0;
      sat.chip.dataset.up = String(up);
      sat.chip.setAttribute("aria-pressed", String(sat === selected));
    });
  };

  const select = (sat) => {
    selected = sat;
    updateChips();
    updateDetail();
    draw();
  };

  const tick = () => {
    draw();
    updateChips();
    updateDetail();
  };

  /* ---------- Größe und Eingaben ---------- */

  const resize = () => {
    const dpr = window.devicePixelRatio || 1;
    const width = window.innerWidth;
    const height = window.innerHeight;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    /* Die ganze Karte bleibt sichtbar, mittig auf der Fläche. */
    const scale = Math.min(width / 360, height / 180);
    view = {
      width,
      height,
      scale,
      x0: (width - 360 * scale) / 2,
      y0: (height - 180 * scale) / 2,
    };
    draw();
  };

  let hoverQueued = false;
  canvas.addEventListener("pointermove", (event) => {
    mouse = { x: event.clientX, y: event.clientY };
    if (hoverQueued) return;
    hoverQueued = true;
    window.requestAnimationFrame(() => {
      hoverQueued = false;
      draw();
    });
  });
  canvas.addEventListener("pointerleave", (event) => {
    if (event.pointerType !== "mouse") return;
    mouse = null;
    draw();
  });

  canvas.addEventListener("click", (event) => {
    const x = event.clientX;
    const y = event.clientY;
    let best = null;
    let bestDistance = 20;
    hits.forEach((hit) => {
      const distance = Math.hypot(hit.x - x, hit.y - y);
      if (distance < bestDistance) {
        best = hit.sat;
        bestDistance = distance;
      }
    });
    if (best) select(best);
  });

  let timer = null;
  const start = () => {
    stop();
    timer = window.setInterval(tick, reduceMotion.matches ? 15000 : 1000);
  };
  const stop = () => {
    if (timer !== null) window.clearInterval(timer);
    timer = null;
  };
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      stop();
    } else {
      tick();
      start();
    }
  });
  window.addEventListener("resize", resize);

  /* ---------- Start ---------- */

  const makeSat = (id, label, tle, freq = []) => {
    const lines = tle.map.get(id);
    if (!lines) return null;
    const satrec = satellite.twoline2satrec(lines[0], lines[1]);
    return { id, label, freq, satrec, periodMin: (2 * Math.PI) / satrec.no };
  };

  const init = async () => {
    resize();

    /* Die Karte erscheint sofort, ohne auf die Bahndaten zu warten. */
    fetchJson("assets/data/land.json")
      .then((rings) => {
        land = rings;
        draw();
      })
      .catch(() => {});

    let tle = await loadBase();
    if (!tle.map.size) {
      tle = await loadLive(tle);
      if (!tle) {
        els.name.textContent = "Keine Bahndaten";
        els.status.textContent = "Die Bahndaten konnten nicht geladen werden.";
        return;
      }
    }

    const now = new Date();
    WANTED.forEach(({ id, label, freq }) => {
      const sat = makeSat(id, label, tle, freq);
      if (!sat) return;
      /* Verglühte oder fehlerhafte Satelliten fallen hier heraus. */
      const state = stateAt(sat, now);
      if (!state || state.alt < 150) return;
      sats.push(sat);
    });

    els.status.textContent = describeSource(tle);

    if (!sats.length) {
      els.name.textContent = "Keine Satelliten";
      return;
    }

    sats.forEach((sat) => {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "sat-chip";
      chip.textContent = sat.label;
      chip.setAttribute("aria-pressed", "false");
      chip.addEventListener("click", () => select(sat));
      els.list.append(chip);
      sat.chip = chip;
    });

    sats.forEach((sat) => {
      sat.state = stateAt(sat, now);
    });
    select(sats[0]);
    start();

    /* Aktuelle Bahndaten nachladen und die Bahnen still austauschen. */
    if (!tle.fresh) {
      loadLive(tle).then((live) => {
        if (!live) return;
        sats.forEach((sat) => {
          const fresh = makeSat(sat.id, sat.label, live);
          if (fresh) {
            sat.satrec = fresh.satrec;
            sat.periodMin = fresh.periodMin;
          }
        });
        els.status.textContent = describeSource(live);
        tick();
      });
    }
  };

  init();
})();
