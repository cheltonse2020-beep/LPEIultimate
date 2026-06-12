/**
 * location.js — Módulo de Geolocalização da ARIDIA
 * ─────────────────────────────────────────────────
 * Funções exportadas (globais, usadas por main.js):
 *   getUserLocation(map)     — pede localização ao browser e atualiza o mapa
 *   centerMapOnUser(...)     — centra o Leaflet na posição + cria marcador pulse
 *   reverseGeocode(lat, lng) — converte coords em cidade/distrito/país via Nominatim
 *   saveLocation(...)        — guarda localização no localStorage
 *   loadSavedLocation()      — carrega última localização guardada
 *   initSavedLocation(map)   — aplica a última localização guardada ao abrir o mapa
 *
 * Compatível: Chrome, Edge, Firefox, Android, iPhone (ES6+)
 */

"use strict";

/* ═══════════════════════════════════════
   Constantes
═══════════════════════════════════════ */
const LOC_STORAGE_KEY = "aridia_last_location";
const NOMINATIM_ENDPOINT = "https://nominatim.openstreetmap.org/reverse";
const NOMINATIM_HEADERS = { "User-Agent": "ARIDIA-App/1.0 (drought-monitor)" };

/* ═══════════════════════════════════════
   Indicador visual de estado
═══════════════════════════════════════ */

/**
 * Atualiza o pill de estado (#locStatus) na interface.
 * @param {"ok"|"err"|"loading"|null} tipo
 * @param {string} mensagem
 */
function setLocStatus(tipo, mensagem) {
  const el = document.getElementById("locStatus");
  if (!el) return;

  el.classList.remove("hidden", "loc-ok", "loc-err", "loc-loading");

  if (tipo === "ok") {
    el.className = "loc-status loc-ok";
    el.innerHTML = `🟢 ${mensagem}`;
  } else if (tipo === "err") {
    el.className = "loc-status loc-err";
    el.innerHTML = `🔴 ${mensagem}`;
  } else if (tipo === "loading") {
    el.className = "loc-status loc-loading";
    el.innerHTML = `⏳ ${mensagem}`;
  }

  /* Auto-ocultar mensagens de sucesso após 6 s */
  if (tipo === "ok") {
    clearTimeout(el._hideTimer);
    el._hideTimer = setTimeout(() => el.classList.add("loc-fade"), 4000);
  }
}

/* ═══════════════════════════════════════
   Geocoding reverso — Nominatim / OSM
═══════════════════════════════════════ */

/**
 * Converte coordenadas em endereço humano via OpenStreetMap Nominatim.
 * @param {number} lat
 * @param {number} lng
 * @returns {Promise<{cidade:string, distrito:string, pais:string, displayName:string}>}
 */
async function reverseGeocode(lat, lng) {
  try {
    const url =
      `${NOMINATIM_ENDPOINT}` +
      `?lat=${lat.toFixed(6)}&lon=${lng.toFixed(6)}` +
      `&format=json&accept-language=pt&zoom=10`;

    const res = await fetch(url, { headers: NOMINATIM_HEADERS });
    if (!res.ok) throw new Error("Nominatim error " + res.status);

    const data = await res.json();
    const a = data.address || {};

    return {
      /* Cobre cidades grandes, vilas, aldeias e municípios */
      cidade:
        a.city ||
        a.town ||
        a.village ||
        a.municipality ||
        a.county ||
        a.suburb ||
        "Desconhecida",
      distrito: a.state || a.region || a.county || "",
      pais: a.country || "",
      displayName: data.display_name || `${lat.toFixed(4)}, ${lng.toFixed(4)}`,
    };
  } catch (err) {
    console.warn("[ARIDIA] reverseGeocode falhou:", err);
    return { cidade: "Desconhecida", distrito: "", pais: "", displayName: "" };
  }
}

/* ═══════════════════════════════════════
   Persistência — localStorage
═══════════════════════════════════════ */

/**
 * Guarda latitude, longitude e dados geocodificados no localStorage.
 * @param {number} lat
 * @param {number} lng
 * @param {{cidade:string, distrito:string, pais:string}} geocoded
 */
function saveLocation(lat, lng, geocoded) {
  const payload = {
    lat,
    lng,
    geocoded,
    timestamp: Date.now(),
  };
  try {
    localStorage.setItem(LOC_STORAGE_KEY, JSON.stringify(payload));
  } catch (err) {
    console.warn("[ARIDIA] Não foi possível guardar localização:", err);
  }
}

/**
 * Carrega a última localização guardada do localStorage.
 * @returns {{lat:number, lng:number, geocoded:object, timestamp:number}|null}
 */
function loadSavedLocation() {
  try {
    const raw = localStorage.getItem(LOC_STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/* ═══════════════════════════════════════
   Marcador Leaflet com animação pulse
═══════════════════════════════════════ */

/**
 * Centra o mapa Leaflet na posição do utilizador (zoom 13),
 * cria um marcador azul #4fa8f0 com animação pulse e abre o popup.
 *
 * @param {L.Map}  map       — instância Leaflet
 * @param {number} lat
 * @param {number} lng
 * @param {string} popupHtml — HTML do popup
 * @returns {L.Marker}
 */
function centerMapOnUser(map, lat, lng, popupHtml) {
  /* Remove marcador anterior se existir */
  if (window._aridiaPulseMarker) {
    map.removeLayer(window._aridiaPulseMarker);
    window._aridiaPulseMarker = null;
  }

  /* Centra o mapa com zoom 13 */
  map.setView([lat, lng], 13, { animate: true, duration: 0.8 });

  /* Ícone personalizado com animação pulse */
  const icon = L.divIcon({
    className: "",
    html: `<div class="loc-pulse-wrap" aria-label="Minha localização">
             <div class="loc-pulse-dot"></div>
             <div class="loc-pulse-ring r1"></div>
             <div class="loc-pulse-ring r2"></div>
           </div>`,
    iconSize: [48, 48],
    iconAnchor: [24, 24],
    popupAnchor: [0, -28],
  });

  window._aridiaPulseMarker = L.marker([lat, lng], {
    icon,
    zIndexOffset: 200,
  })
    .addTo(map)
    .bindPopup(popupHtml, { maxWidth: 300, className: "loc-leaflet-popup" })
    .openPopup();

  return window._aridiaPulseMarker;
}

/* ═══════════════════════════════════════
   Função principal — obter localização
═══════════════════════════════════════ */

/**
 * Pede a localização ao browser, faz geocoding reverso,
 * guarda no localStorage, centra o mapa e atualiza a dashboard.
 *
 * @param {L.Map} map — instância Leaflet ativa
 */
async function getUserLocation(map) {
  /* Verificar suporte do browser */
  if (!navigator.geolocation) {
    setLocStatus(
      "err",
      "Geolocalização não suportada neste browser. Utilize a pesquisa para selecionar uma região."
    );
    return;
  }

  setLocStatus("loading", "A obter localização…");

  const options = {
    enableHighAccuracy: true, /* GPS quando disponível */
    timeout: 15000,           /* 15 s máximo */
    maximumAge: 30000,        /* aceitar posição até 30 s antiga */
  };

  navigator.geolocation.getCurrentPosition(
    /* ── Sucesso ── */
    async (pos) => {
      const lat = pos.coords.latitude;
      const lng = pos.coords.longitude;
      const acc = Math.round(pos.coords.accuracy); /* metros */

      /* 1. Geocoding reverso */
      const geo = await reverseGeocode(lat, lng);

      /* 2. Guardar no localStorage */
      saveLocation(lat, lng, geo);

      /* 3. Construir popup */
      const popupHtml = _buildPopup({
        titulo: "📍 Minha Localização",
        lat,
        lng,
        acc,
        cidade: geo.cidade,
        distrito: geo.distrito,
        pais: geo.pais,
      });

      /* 4. Centrar mapa + marcador */
      centerMapOnUser(map, lat, lng, popupHtml);

      /* 5. Indicador visual */
      setLocStatus("ok", `Localização encontrada — ${geo.cidade}`);

      /* 6. Atualizar dashboard ARIDIA com a cidade/região */
      if (typeof carregarResumo === "function") {
        await carregarResumo(geo.cidade);
      }
    },

    /* ── Erro ── */
    (err) => {
      const msgs = {
        [err.PERMISSION_DENIED]:
          "Permissão de localização recusada. Não foi possível obter a sua localização. Utilize a pesquisa para selecionar uma região.",
        [err.POSITION_UNAVAILABLE]:
          "Posição não disponível. Não foi possível obter a sua localização. Utilize a pesquisa para selecionar uma região.",
        [err.TIMEOUT]:
          "Tempo de espera esgotado. Não foi possível obter a sua localização. Utilize a pesquisa para selecionar uma região.",
      };
      setLocStatus("err", msgs[err.code] || "Não foi possível obter a sua localização. Utilize a pesquisa para selecionar uma região.");
    },

    options
  );
}

/* ═══════════════════════════════════════
   Restaurar última localização guardada
═══════════════════════════════════════ */

/**
 * Ao abrir o mapa, carrega e aplica a última localização guardada.
 * Centraliza o mapa nessa posição sem pedir nova permissão.
 *
 * @param {L.Map} map
 */
async function initSavedLocation(map) {
  const saved = loadSavedLocation();
  if (!saved || !saved.lat || !saved.lng) return;

  const { lat, lng, geocoded: geo, timestamp } = saved;

  /* Idade da localização guardada */
  const idadeMin = Math.round((Date.now() - timestamp) / 60000);
  const idadeStr =
    idadeMin < 60
      ? `há ${idadeMin} min`
      : `há ${Math.round(idadeMin / 60)} h`;

  const popupHtml = _buildPopup({
    titulo: "📍 Última Localização",
    lat,
    lng,
    acc: null,
    cidade: geo?.cidade || "—",
    distrito: geo?.distrito || "",
    pais: geo?.pais || "—",
    extra: `<div class="loc-popup-row loc-popup-muted">Guardada ${idadeStr}</div>`,
  });

  centerMapOnUser(map, lat, lng, popupHtml);
  setLocStatus("ok", `Última localização: ${geo?.cidade || "guardada"} (${idadeStr})`);
}

/* ═══════════════════════════════════════
   Utilitário interno — construir popup
═══════════════════════════════════════ */

/**
 * @private
 */
function _buildPopup({ titulo, lat, lng, acc, cidade, distrito, pais, extra = "" }) {
  return `
    <div class="loc-popup">
      <div class="loc-popup-title">${titulo}</div>
      <div class="loc-popup-row"><b>Latitude:</b> ${lat.toFixed(6)}</div>
      <div class="loc-popup-row"><b>Longitude:</b> ${lng.toFixed(6)}</div>
      ${acc !== null ? `<div class="loc-popup-row"><b>Precisão:</b> ±${acc} m</div>` : ""}
      <div class="loc-popup-divider"></div>
      <div class="loc-popup-row"><b>Cidade:</b> ${cidade}</div>
      ${distrito ? `<div class="loc-popup-row"><b>Distrito:</b> ${distrito}</div>` : ""}
      <div class="loc-popup-row"><b>País:</b> ${pais}</div>
      ${extra}
    </div>`;
}
