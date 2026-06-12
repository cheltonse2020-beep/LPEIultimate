const slidesContainer = document.getElementById("slidesContainer");
const dots = Array.from(document.querySelectorAll(".dot"));
const lightBtn = document.getElementById("lightBtn");
const darkBtn = document.getElementById("darkBtn");
const moreBtn = document.getElementById("moreBtn");
const menuPanel = document.getElementById("menuPanel");
const mapBtn = document.getElementById("mapBtn");
const closeMapBtn = document.getElementById("closeMap");
const mapOverlay = document.getElementById("mapOverlay");
const regionsBtn = document.getElementById("regionsBtn");
const regionsPanel = document.getElementById("regionsPanel");
const closeRegions = document.getElementById("closeRegions");
const regionSearch = document.getElementById("regionSearch");

const resumoCard = document.getElementById("resumoCard");
const indicadoresGrid = document.getElementById("indicadoresGrid");
const previsoesGrid = document.getElementById("previsoesGrid");
const comparacaoGrid = document.getElementById("comparacaoGrid");
const regionsList = document.getElementById("regionsList");
const filtroPeriodo = document.getElementById("filtroPeriodo");

let currentSlide = 0;
let startX = 0;
let currentMap = null;
let mapMarkers = [];
let ultimoResumo = null;    /* último JSON de /api/resumo  — usado no PDF */
let ultimaPrevisao = null;  /* último JSON de /api/previsao — usado no PDF */

/* ---------------------------
  Tema claro/escuro
---------------------------- */
function loadTheme() {
  const saved = localStorage.getItem("aridia-theme");
  if (saved === "dark") document.body.classList.add("dark");
}
function setTheme(mode) {
  if (mode === "dark") document.body.classList.add("dark");
  else document.body.classList.remove("dark");
  localStorage.setItem("aridia-theme", mode);
}
if (lightBtn) lightBtn.addEventListener("click", () => setTheme("light"));
if (darkBtn) darkBtn.addEventListener("click", () => setTheme("dark"));

/* ---------------------------
  Navegação horizontal
---------------------------- */
function goToSlide(index) {
  const total = 5;
  currentSlide = Math.max(0, Math.min(total - 1, index));
  slidesContainer.style.transform = `translateX(-${currentSlide * 100}vw)`;
  dots.forEach((d, i) => d.classList.toggle("active", i === currentSlide));
}
dots.forEach((dot) => {
  dot.addEventListener("click", () => goToSlide(Number(dot.dataset.index)));
});

slidesContainer.addEventListener("touchstart", (e) => {
  startX = e.touches[0].clientX;
});
slidesContainer.addEventListener("touchend", (e) => {
  const endX = e.changedTouches[0].clientX;
  const delta = startX - endX;
  if (Math.abs(delta) > 40) {
    if (delta > 0) goToSlide(currentSlide + 1);
    else goToSlide(currentSlide - 1);
  }
});

/* ---------------------------
  Menu 3 pontos
---------------------------- */
moreBtn.addEventListener("click", () => {
  menuPanel.classList.toggle("open");
});
document.addEventListener("click", (e) => {
  if (!menuPanel.contains(e.target) && e.target !== moreBtn) {
    menuPanel.classList.remove("open");
  }
});

/* ---------------------------
  Painel de regiões
---------------------------- */
regionsBtn.addEventListener("click", () => regionsPanel.classList.add("open"));
closeRegions.addEventListener("click", () => regionsPanel.classList.remove("open"));

function renderRegions(regioes, filtro = "") {
  const list = regioes.filter((r) =>
    `${r.nome} ${r.pais}`.toLowerCase().includes(filtro.toLowerCase())
  );
  regionsList.innerHTML = list
    .map(
      (r) => `
      <button class="card glass region-card-btn"
              data-nome="${r.nome}"
              style="margin:8px 0; width:100%; text-align:left; border:none; cursor:pointer;">
        <h4>${r.nome}, ${r.pais}</h4>
        <p class="muted">Estado: ${r.estado}</p>
        <p>CDI: ${r.cdi} | Humidade: ${r.humidade}</p>
      </button>
    `
    )
    .join("");

  regionsList.querySelectorAll(".region-card-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const nome = btn.dataset.nome;
      regionsPanel.classList.remove("open");
      goToSlide(0);
      await carregarResumo(nome);
    });
  });
}

/* ---------------------------
  Mapa Leaflet — estilo Apple Weather
---------------------------- */
let radarLayers = [];
let radarTimestamps = [];
let currentRadarIdx = 1;
let forecastPlaying = false;
let forecastTimer = null;
let locationMarker = null;
let activeLayer = "cdiad";
let watchId = null;          /* ID do watchPosition para rastrear em tempo real */
let primeiraLocalizacao = true; /* centra o mapa só na 1ª posição */
let copernicusActiveLayer = null; /* Camada WMS Copernicus ativa */

/* Coordenadas do local atualmente selecionado — atualizadas por carregarResumo()
   e usadas em carregarGraficos() para pedir dados ERA5 */
let coordsAtuais = { lat: 41.30, lng: -7.74 };

const COPERNICUS_WMS_URL = "https://drought.emergency.copernicus.eu/api/wms";

/* Camadas seguras para EPSG:3857 (Leaflet) — evitar smang, spaST, spaLT */
const COPERNICUS_LAYER_MAP = {
  cdiad:         { nome: "Índice de Seca CDI",      icone: "🌵" },
  smian:         { nome: "Humidade do Solo",         icone: "💦" },
  rdria:         { nome: "Risco Agrícola",           icone: "🌾" },
  spgTS:         { nome: "SPI Global",               icone: "📊" },
  lfinx_300_lgs: { nome: "Low Flow Index",           icone: "🏞️" },
  fpanv:         { nome: "Vegetação / fAPAR",        icone: "🌿" },
  msfTS:         { nome: "Previsão Seca / Húmido",   icone: "🔮" },
};

/* Coordenadas das regiões monitorizadas — usadas em Open-Meteo e no mapa */
const CIDADES_COORDS = {
  "Vila Real":    { lat: 41.30, lng: -7.74, pais: "Portugal"   },
  "Douro":        { lat: 41.16, lng: -7.79, pais: "Portugal"   },
  "Alentejo":     { lat: 38.50, lng: -8.00, pais: "Portugal"   },
  "Lisboa":       { lat: 38.72, lng: -9.14, pais: "Portugal"   },
  "Maputo":       { lat: -25.97, lng: 32.58, pais: "Moçambique" },
  "Gaza":         { lat: -23.02, lng: 32.72, pais: "Moçambique" },
  "Beira":        { lat: -19.84, lng: 34.84, pais: "Moçambique" },
  "Cabo Delgado": { lat: -12.33, lng: 39.32, pais: "Moçambique" },
};

/* Lista estática de regiões — painel lateral (sem API simulada) */
const REGIOES_LISTA = [
  { nome: "Vila Real",    pais: "Portugal",    estado: "Vigilância", cdi: "—", humidade: "—" },
  { nome: "Douro",        pais: "Portugal",    estado: "Alerta",     cdi: "—", humidade: "—" },
  { nome: "Alentejo",     pais: "Portugal",    estado: "Vigilância", cdi: "—", humidade: "—" },
  { nome: "Lisboa",       pais: "Portugal",    estado: "Normal",     cdi: "—", humidade: "—" },
  { nome: "Maputo",       pais: "Moçambique",  estado: "Alerta",     cdi: "—", humidade: "—" },
  { nome: "Gaza",         pais: "Moçambique",  estado: "Crítico",    cdi: "—", humidade: "—" },
  { nome: "Beira",        pais: "Moçambique",  estado: "Vigilância", cdi: "—", humidade: "—" },
  { nome: "Cabo Delgado", pais: "Moçambique",  estado: "Alerta",     cdi: "—", humidade: "—" },
];

/* Devolve a data do último mês completo com offset (CDI é publicado ~1 mês depois) */
function ultimaDataCopernicus(offsetMeses = 1) {
  const d = new Date();
  d.setDate(1);                     // dia 1 para evitar overflows
  d.setMonth(d.getMonth() - offsetMeses);
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  return `${d.getFullYear()}-${mm}-01`;
}

/* Cria uma instância L.tileLayer.wms para a camada Copernicus indicada.
   - version 1.3.0 + crs EPSG:4326 → Leaflet envia bbox em graus, não em metros,
     evitando o deslocamento para o Reino Unido / Holanda.
   - time → garante que o servidor devolve dados reais (sem data, muitas camadas
     devolvem um tile transparente). */
function criarLayerWMS(layerName) {
  return L.tileLayer.wms(COPERNICUS_WMS_URL, {
    layers:      layerName,
    format:      "image/png",
    transparent: true,
    version:     "1.3.0",
    crs:         L.CRS.EPSG4326,
    time:        ultimaDataCopernicus(1),
    attribution: "Copernicus Emergency Management Service",
    opacity:     0.75,
  });
}

function corEstado(estado) {
  if (estado === "Normal") return "#3b82f6";
  if (estado === "Vigilância") return "#f4c542";
  if (estado === "Alerta") return "#ef4444";
  return "#8f1f1f";
}

/* Data formatada em português */
function dataHoje() {
  return new Date().toLocaleDateString("pt-PT", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

/* Converte código WMO de tempo em emoji */
function wmoParaEmoji(code) {
  if (code === 0) return "☀️";
  if (code === 1) return "🌤️";
  if (code === 2) return "⛅";
  if (code === 3) return "☁️";
  if (code <= 48) return "🌫️";
  if (code <= 55) return "🌦️";
  if (code <= 67) return "🌧️";
  if (code <= 77) return "🌨️";
  if (code <= 82) return "🌧️";
  if (code <= 99) return "⛈️";
  return "⛅";
}

/* Busca temperatura real via Open-Meteo (gratuito, sem API key) */
async function obterClima(lat, lng) {
  try {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(4)}&longitude=${lng.toFixed(4)}&current=temperature_2m,weathercode&timezone=auto`;
    const res = await fetch(url);
    const data = await res.json();
    const temp = Math.round(data.current.temperature_2m);
    const icone = wmoParaEmoji(data.current.weathercode);
    return { temp, icone };
  } catch {
    return { temp: "--", icone: "⛅" };
  }
}

/* Atualiza o marcador com posição e clima em tempo real */
async function atualizarMarcadorLocal(pos) {
  const lat = pos.coords.latitude;
  const lng = pos.coords.longitude;

  if (primeiraLocalizacao && currentMap) {
    currentMap.setView([lat, lng], 7, { animate: true });
    primeiraLocalizacao = false;
  }

  const { temp, icone } = await obterClima(lat, lng);

  if (locationMarker && currentMap) currentMap.removeLayer(locationMarker);
  locationMarker = criarMarcadorLocal(lat, lng, temp, icone);
  if (currentMap) locationMarker.addTo(currentMap);
}

/* Marcador de localização customizado */
function criarMarcadorLocal(lat, lng, temp, icone) {
  const icon = L.divIcon({
    className: "",
    html: `
      <div class="loc-marker-wrap">
        <div class="loc-bubble">
          <div class="loc-temp">${temp}°</div>
          <div class="loc-icon">${icone}</div>
        </div>
        <div class="loc-pointer"></div>
        <div class="loc-label">Localização atual</div>
      </div>`,
    iconSize: [80, 110],
    iconAnchor: [40, 80],
  });
  return L.marker([lat, lng], { icon, zIndexOffset: 100 });
}

/* Carregar camadas de radar da RainViewer */
async function carregarRadar() {
  if (!currentMap) return;
  try {
    const res = await fetch("https://api.rainviewer.com/public/weather-maps.json");
    const data = await res.json();
    const frames = [...(data.radar.past || []), ...(data.radar.nowcast || [])].slice(-7);
    radarTimestamps = frames;

    radarLayers.forEach((l) => currentMap.removeLayer(l));
    radarLayers = frames.map((frame) =>
      L.tileLayer(
        `https://tilecache.rainviewer.com${frame.path}/256/{z}/{x}/{y}/4/1_1.png`,
        { opacity: 0, tileSize: 256, zIndex: 2 }
      )
    );
    radarLayers.forEach((l) => l.addTo(currentMap));
    mostrarRadar(currentRadarIdx);
  } catch (e) {
    console.warn("RainViewer não disponível:", e);
  }
}

function mostrarRadar(idx) {
  radarLayers.forEach((l, i) => l.setOpacity(i === idx ? 0.65 : 0));
  currentRadarIdx = idx;

  const slider = document.getElementById("forecastSlider");
  if (slider) slider.value = idx;

  const spans = document.querySelectorAll(".forecast-times span");
  spans.forEach((s, i) => s.classList.toggle("f-active", i === idx));
}

/* Controlo play/pause do radar */
function toggleForecast() {
  forecastPlaying = !forecastPlaying;
  const btn = document.getElementById("forecastPlayBtn");
  if (forecastPlaying) {
    btn.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>`;
    forecastTimer = setInterval(() => {
      const next = (currentRadarIdx + 1) % radarLayers.length;
      mostrarRadar(next);
    }, 900);
  } else {
    btn.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><polygon points="5 3 19 12 5 21 5 3"/></svg>`;
    clearInterval(forecastTimer);
  }
}

async function openMap() {
  mapOverlay.classList.remove("hidden");

  /* Preencher data */
  const dateEl = document.getElementById("forecastDate");
  if (dateEl) dateEl.textContent = dataHoje();

  if (!currentMap) {
    /* Mapa escuro CartoDB — centrado em Vila Real */
    currentMap = L.map("map", { zoomControl: false }).setView([41.30, -7.74], 8);
    L.tileLayer(
      "https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png",
      {
        attribution:
          '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>',
        subdomains: "abcd",
        maxZoom: 19,
      }
    ).addTo(currentMap);

    /* Camada WMS — Copernicus CEMS (CDI por defeito) */
    copernicusActiveLayer = criarLayerWMS("cdiad");
    copernicusActiveLayer.addTo(currentMap);

    /* Preencher data de referência dos dados Copernicus */
    const dataRefEl = document.getElementById("copernicusDataRef");
    if (dataRefEl) dataRefEl.textContent = ultimaDataCopernicus(1);

    /* Geolocalização em TEMPO REAL com watchPosition */
    primeiraLocalizacao = true;
    if (navigator.geolocation) {
      watchId = navigator.geolocation.watchPosition(
        atualizarMarcadorLocal,
        async () => {
          /* Sem permissão — fallback para Lisboa com clima real */
          const { temp, icone } = await obterClima(41.30, -7.74);
          locationMarker = criarMarcadorLocal(41.30, -7.74, temp, icone);
          locationMarker.addTo(currentMap);
        },
        { enableHighAccuracy: true, maximumAge: 10000, timeout: 20000 }
      );
    } else {
      obterClima(41.30, -7.74).then(({ temp, icone }) => {
        locationMarker = criarMarcadorLocal(41.30, -7.74, temp, icone);
        locationMarker.addTo(currentMap);
      });
    }

    /* Radar de precipitação */
    await carregarRadar();

    /* Slider de previsão */
    const slider = document.getElementById("forecastSlider");
    if (slider) {
      slider.max = Math.max(radarLayers.length - 1, 6);
      slider.addEventListener("input", () => mostrarRadar(Number(slider.value)));
    }

    /* Botão play */
    const playBtn = document.getElementById("forecastPlayBtn");
    if (playBtn) playBtn.addEventListener("click", toggleForecast);

    /* Botão localizar */
    const locBtn = document.getElementById("mapLocateBtn");
    if (locBtn) {
      locBtn.addEventListener("click", () => {
        if (locationMarker) {
          currentMap.setView(locationMarker.getLatLng(), 8, { animate: true });
        }
      });
    }

    /* Botão camadas */
    const layersBtn = document.getElementById("mapLayersBtn");
    const layerMenuBtn = document.getElementById("mapLayerMenuBtn");
    const dropdown = document.getElementById("mapLayerDropdown");
    if (layersBtn && dropdown) {
      layersBtn.addEventListener("click", () => dropdown.classList.toggle("hidden"));
    }
    if (layerMenuBtn && dropdown) {
      layerMenuBtn.addEventListener("click", () => dropdown.classList.toggle("hidden"));
    }

    /* Opções de camada */
    document.querySelectorAll(".layer-opt").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".layer-opt").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        activeLayer = btn.dataset.layer;
        dropdown.classList.add("hidden");

        /* Remover camada WMS anterior e criar nova */
        if (currentMap && copernicusActiveLayer) {
          currentMap.removeLayer(copernicusActiveLayer);
        }
        copernicusActiveLayer = criarLayerWMS(activeLayer);
        if (currentMap) copernicusActiveLayer.addTo(currentMap);

        /* Atualizar título da legenda e info box */
        const titleEl    = document.getElementById("mapLegendTitle");
        const infoNameEl = document.getElementById("copernicusLayerName");
        const dataRefEl2 = document.getElementById("copernicusDataRef");
        const info = COPERNICUS_LAYER_MAP[activeLayer];
        if (titleEl)    titleEl.textContent    = info ? `${info.icone} ${info.nome}` : activeLayer;
        if (infoNameEl) infoNameEl.textContent = info ? `${info.nome}` : activeLayer;
        if (dataRefEl2) dataRefEl2.textContent = ultimaDataCopernicus(1);
      });
    });

    /* Fechar dropdown ao clicar fora */
    currentMap.on("click", () => {
      if (dropdown) dropdown.classList.add("hidden");
    });

    /* Restaurar última localização guardada (location.js) */
    if (typeof initSavedLocation === "function") {
      setTimeout(() => initSavedLocation(currentMap), 500);
    }
  }

  /* Reativar GPS ao reabrir o mapa (se foi parado ao fechar) */
  if (currentMap && watchId === null && navigator.geolocation) {
    primeiraLocalizacao = false; /* não forçar recentrar ao reabrir */
    watchId = navigator.geolocation.watchPosition(
      atualizarMarcadorLocal,
      () => {},
      { enableHighAccuracy: true, maximumAge: 10000, timeout: 20000 }
    );
  }

  setTimeout(() => currentMap.invalidateSize(), 120);
}

function closeMap() {
  mapOverlay.classList.add("hidden");
  if (forecastPlaying) toggleForecast();
  /* Parar rastreamento GPS ao fechar o mapa */
  if (watchId !== null) {
    navigator.geolocation.clearWatch(watchId);
    watchId = null;
  }
}

mapBtn.addEventListener("click", openMap);
closeMapBtn.addEventListener("click", closeMap);

/* ---------------------------
  Dashboard
---------------------------- */
async function carregarResumo(cidade = "Vila Real") {
  const coords = CIDADES_COORDS[cidade] || CIDADES_COORDS["Vila Real"];
  const pais = coords.pais;

  /* Guardar coordenadas ativas para uso nos gráficos ERA5 */
  coordsAtuais = { lat: coords.lat, lng: coords.lng };
  const agora = new Date().toLocaleTimeString("pt-PT", { hour: "2-digit", minute: "2-digit" });

  /* Dados reais via Open-Meteo (sem chave, gratuito) */
  let temp = "--", hum = "--", prec = "--", vento = "--", icone = "⛅";
  try {
    const url =
      `https://api.open-meteo.com/v1/forecast` +
      `?latitude=${coords.lat}&longitude=${coords.lng}` +
      `&current=temperature_2m,relative_humidity_2m,precipitation,weathercode,windspeed_10m` +
      `&timezone=auto`;
    const res = await fetch(url);
    const json = await res.json();
    const c = json.current;
    temp  = Math.round(c.temperature_2m);
    hum   = c.relative_humidity_2m;
    prec  = c.precipitation;
    vento = Math.round(c.windspeed_10m);
    icone = wmoParaEmoji(c.weathercode);
  } catch {
    console.warn("[ARIDIA] Open-Meteo indisponível");
  }

  /* Guardar formato compatível com gerarPDF() */
  ultimoResumo = {
    regiao: `${cidade}, ${pais}`,
    indice_seca: { nome: "Temp.", valor: `${temp}°C`, estado: icone },
    ultima_atualizacao: `${agora} · Open-Meteo`,
    resumo_inteligente:
      `Dados meteorológicos em tempo real para ${cidade}. ` +
      `O índice de seca CDI está disponível no mapa Copernicus.`,
    indicadores: {
      precipitacao:     `${prec} mm`,
      humidade_solo:    `${hum}%`,
      temperatura:      `${temp}°C`,
      reservatorios:    "Ver mapa",
      spi:              "Ver mapa",
      impacto_agricola: "Ver mapa CDI",
    },
  };

  resumoCard.innerHTML = `
    <div class="hero-content">
      <div class="hero-left">
        <h2 class="hero-location">📍 ${cidade}, ${pais}</h2>
        <p class="hero-update">🕒 ${agora} · Open-Meteo (tempo real)</p>
        <p class="hero-label">Temperatura atual</p>
        <p class="hero-main-value">${temp}°C</p>
        <span class="hero-status">${icone}</span>
        <p class="hero-summary">Meteorologia em tempo real via Open-Meteo. Índice de seca CDI disponível no mapa Copernicus.</p>
      </div>
      <div class="hero-right">
        <div style="font-size:4.5rem;text-align:center;line-height:1;">${icone}</div>
        <div style="text-align:center;font-size:0.9rem;color:var(--muted);margin-top:14px;line-height:2.2;">
          💧 ${hum}%&nbsp;&nbsp;💨 ${vento} km/h<br>🌧️ ${prec} mm
        </div>
        <div style="text-align:center;margin-top:12px;font-size:0.78rem;">
          🌵 CDI:
          <button onclick="document.getElementById('mapBtn').click()" style="background:none;border:none;color:var(--primary);cursor:pointer;font-size:0.78rem;text-decoration:underline;padding:0;">
            ver mapa →
          </button>
        </div>
      </div>
    </div>
  `;

  indicadoresGrid.innerHTML = [
    { icon: "🌡️", title: "Temperatura",       value: `${temp}°C`,     sub: "Open-Meteo",     cls: "sub-neutral" },
    { icon: "💧",  title: "Humidade Relativa", value: `${hum}%`,       sub: "Open-Meteo",     cls: "sub-neutral" },
    { icon: "🌧️", title: "Precipitação",      value: `${prec} mm`,    sub: "Open-Meteo",     cls: "sub-neutral" },
    { icon: "💨",  title: "Vento",             value: `${vento} km/h`, sub: "Open-Meteo",     cls: "sub-neutral" },
    { icon: "🌵",  title: "CDI — Seca",        value: "Mapa",          sub: "Copernicus WMS", cls: "sub-warn"    },
    { icon: "❄️", title: "SPI",               value: "Mapa",          sub: "Copernicus WMS", cls: "sub-warn"    },
  ].map(({ icon, title, value, sub, cls }) => `
    <div class="metric-card">
      <div class="metric-head">
        <span class="metric-icon">${icon}</span>
        <span class="metric-title">${title}</span>
      </div>
      <div class="metric-value">${value}</div>
      <div class="metric-sub ${cls}">${sub}</div>
    </div>`).join("");
}

/* ---------------------------
  Previsões
---------------------------- */
async function carregarPrevisoes() {
  const cidadeAtual = ultimoResumo?.regiao?.split(",")[0]?.trim() || "Vila Real";
  const coords = CIDADES_COORDS[cidadeAtual] || CIDADES_COORDS["Vila Real"];
  const nomes = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];

  try {
    const url =
      `https://api.open-meteo.com/v1/forecast` +
      `?latitude=${coords.lat}&longitude=${coords.lng}` +
      `&daily=temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,weathercode` +
      `&timezone=auto&forecast_days=7`;
    const res = await fetch(url);
    const json = await res.json();
    const d = json.daily;

    const secoDias  = d.precipitation_probability_max.filter((v) => v < 20).length;
    const chuvaDias = d.precipitation_probability_max.filter((v) => v >= 50).length;
    const maxTemp   = Math.max(...d.temperature_2m_max);
    const riscoAgricola =
      maxTemp > 38 ? "Muito Alto" : maxTemp > 33 ? "Alto" : maxTemp > 28 ? "Moderado" : "Baixo";

    /* Guardar em formato compatível com gerarPDF() */
    ultimaPrevisao = {
      dias_7:  { agravamento: `${secoDias} dias secos`,  melhoria: `${chuvaDias} dias c/ chuva`, risco_agricola: riscoAgricola },
      dias_15: { agravamento: "—", melhoria: "—", risco_agricola: "—" },
      dias_30: { agravamento: "—", melhoria: "—", risco_agricola: "—" },
    };

    previsoesGrid.innerHTML = d.time.map((data, i) => {
      const dia = new Date(data);
      const diaNome = nomes[dia.getDay()];
      const emoji = wmoParaEmoji(d.weathercode[i]);
      return `
        <div class="card glass">
          <h4>${diaNome} ${dia.getDate()}/${dia.getMonth() + 1}</h4>
          <div style="font-size:1.6rem;margin:6px 0;">${emoji}</div>
          <p>🌡️ ${Math.round(d.temperature_2m_max[i])}° / ${Math.round(d.temperature_2m_min[i])}°</p>
          <p>💧 ${d.precipitation_sum[i]} mm</p>
          <p style="font-size:0.8rem;color:var(--muted);">☁️ ${d.precipitation_probability_max[i]}% prob.</p>
        </div>`;
    }).join("");

  } catch {
    ultimaPrevisao = null;
    previsoesGrid.innerHTML = `
      <div class="card glass" style="grid-column:1/-1;padding:24px;text-align:center;">
        <p>Previsão meteorológica indisponível.<br>
        <small style="color:var(--muted);">Verifique a ligação à internet.</small></p>
      </div>`;
  }
}

/* ---------------------------
  Comparação
---------------------------- */
function carregarComparacao() {
  const itens = [
    { nome: "CDI", a: "2.8", b: "1.9" },
    { nome: "SPI", a: "-1.7", b: "-0.8" },
    { nome: "Humidade", a: "28%", b: "44%" },
    { nome: "Temperatura", a: "34°C", b: "31°C" },
    { nome: "Precipitação", a: "12 mm", b: "21 mm" },
    { nome: "Reservatórios", a: "41%", b: "58%" },
  ];
  comparacaoGrid.innerHTML = itens
    .map(
      (i) => `
      <div class="card glass">
        <h4>${i.nome}</h4>
        <p>Douro: <strong>${i.a}</strong></p>
        <p>Alentejo: <strong>${i.b}</strong></p>
      </div>
    `
    )
    .join("");
}

/* ---------------------------
  Gráficos Chart.js — dados reais ERA5 (Copernicus CDS)
---------------------------- */
let charts = [];

/* Mapeamento do filtro de período para nº de dias */
const PERIODO_DIAS = { "7d": 7, "30d": 30, "6m": 90, "1a": 90, "5a": 90 };

/* Opções comuns Chart.js adaptadas ao tema ARIDIA */
function opcoesGrafico(yLabel = "") {
  const dark = document.body.classList.contains("dark");
  const cor  = dark ? "rgba(255,255,255,0.55)" : "rgba(0,0,0,0.55)";
  const grid = dark ? "rgba(255,255,255,0.08)" : "rgba(0,0,0,0.08)";
  return {
    responsive: true,
    maintainAspectRatio: true,
    plugins: { legend: { display: false } },
    scales: {
      x: {
        ticks: { color: cor, maxTicksLimit: 8, maxRotation: 0 },
        grid:  { color: grid },
      },
      y: {
        ticks: { color: cor },
        grid:  { color: grid },
        title: { display: !!yLabel, text: yLabel, color: cor, font: { size: 11 } },
      },
    },
  };
}

async function carregarGraficos() {
  /* Destruir gráficos anteriores */
  charts.forEach((c) => c.destroy());
  charts = [];

  const gridEl = document.querySelector(".chart-grid");
  if (!gridEl) return;

  /* ── Estado de carregamento ─────────────────────────────── */
  gridEl.innerHTML = `
    <div class="glass" style="grid-column:1/-1;padding:44px 24px;text-align:center;border-radius:18px;">
      <div class="era5-spinner"></div>
      <p style="color:var(--muted);margin-top:16px;font-size:0.9rem;">
        A carregar dados ERA5 · Copernicus CDS…
      </p>
    </div>`;

  /* Nº de dias conforme filtro */
  const periodo = filtroPeriodo?.value || "30d";
  const dias    = PERIODO_DIAS[periodo] || 30;
  const { lat, lng } = coordsAtuais;

  try {
    const res = await fetch(
      `/api/copernicus/historico?latitude=${lat}&longitude=${lng}&dias=${dias}`
    );

    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.erro || `HTTP ${res.status}`);
    }

    const dados = await res.json();
    if (dados.erro) throw new Error(dados.erro);

    const { datas, temperatura, precipitacao, humidadeSolo, fonte, periodo: p } = dados;

    /* Etiquetas: só MM-DD para economizar espaço */
    const labels = datas.map((d) => d.slice(5));

    /* ── Reconstruir a grelha com 3 canvas ─────────────────── */
    gridEl.innerHTML = `
      <div class="chart-card glass">
        <div class="chart-card-title">🌡️ Temperatura (°C)</div>
        <canvas id="chartTemperatura"></canvas>
      </div>
      <div class="chart-card glass">
        <div class="chart-card-title">🌧️ Precipitação (mm/dia)</div>
        <canvas id="chartPrecipitacao"></canvas>
      </div>
      <div class="chart-card glass">
        <div class="chart-card-title">💦 Humidade do Solo (%)</div>
        <canvas id="chartHumidade"></canvas>
      </div>
      <div class="glass era5-footer">
        📡 <strong>${fonte}</strong>
        &nbsp;·&nbsp; ${p?.inicio ?? datas[0]} → ${p?.fim ?? datas[datas.length - 1]}
        &nbsp;·&nbsp; 📍 ${lat.toFixed(2)}, ${lng.toFixed(2)}
      </div>`;

    /* ── Gráfico Temperatura ────────────────────────────────── */
    const ctxT = document.getElementById("chartTemperatura").getContext("2d");
    charts.push(
      new Chart(ctxT, {
        type: "line",
        data: {
          labels,
          datasets: [{
            data: temperatura,
            borderColor: "#ef4444",
            backgroundColor: "rgba(239,68,68,0.12)",
            fill: true,
            tension: 0.4,
            pointRadius: 2,
            pointHoverRadius: 5,
          }],
        },
        options: opcoesGrafico("°C"),
      })
    );

    /* ── Gráfico Precipitação ───────────────────────────────── */
    const ctxP = document.getElementById("chartPrecipitacao").getContext("2d");
    charts.push(
      new Chart(ctxP, {
        type: "bar",
        data: {
          labels,
          datasets: [{
            data: precipitacao,
            backgroundColor: "rgba(59,130,246,0.55)",
            borderColor: "#3b82f6",
            borderWidth: 1,
            borderRadius: 3,
          }],
        },
        options: opcoesGrafico("mm"),
      })
    );

    /* ── Gráfico Humidade do Solo ───────────────────────────── */
    const ctxH = document.getElementById("chartHumidade").getContext("2d");
    charts.push(
      new Chart(ctxH, {
        type: "line",
        data: {
          labels,
          datasets: [{
            data: humidadeSolo,
            borderColor: "#10b981",
            backgroundColor: "rgba(16,185,129,0.12)",
            fill: true,
            tension: 0.4,
            pointRadius: 2,
            pointHoverRadius: 5,
          }],
        },
        options: opcoesGrafico("%"),
      })
    );

  } catch (err) {
    /* ── Estado de erro ─────────────────────────────────────── */
    const isCreds = /cdsapirc|credencial|key|uid/i.test(err.message);
    gridEl.innerHTML = `
      <div class="glass" style="grid-column:1/-1;padding:40px 24px;text-align:center;border-radius:18px;">
        <div style="font-size:2.6rem;margin-bottom:12px;">⚠️</div>
        <h3 style="margin:0 0 8px;font-size:1.05rem;">Dados ERA5 indisponíveis</h3>
        <p style="color:var(--muted);margin:0 auto;font-size:0.86rem;line-height:1.75;max-width:440px;">
          ${isCreds
            ? `Credenciais Copernicus CDS não configuradas.<br>
               Cria o ficheiro <code>~/.cdsapirc</code> com a tua chave em
               <a href="https://cds.climate.copernicus.eu/" target="_blank" style="color:var(--primary);">cds.climate.copernicus.eu</a>.`
            : `Erro ao obter dados ERA5:<br><code style="font-size:0.8rem;">${err.message}</code>`
          }
        </p>
        <button
          onclick="carregarGraficos()"
          style="margin-top:18px;padding:8px 20px;border-radius:20px;border:1px solid var(--primary);
                 background:transparent;color:var(--primary);cursor:pointer;font-size:0.85rem;">
          🔄 Tentar novamente
        </button>
      </div>`;
  }
}

/* ---------------------------
  Exportar PDF
---------------------------- */
function gerarPDF() {
  const r = ultimoResumo;
  const p = ultimaPrevisao;

  if (!r) {
    alert("Carrega primeiro os dados da dashboard.");
    return;
  }

  const corEstadoPDF = (estado) => {
    if (estado === "Normal")     return "#3b82f6";
    if (estado === "Vigilância") return "#f4c542";
    if (estado === "Alerta")     return "#ef4444";
    return "#8f1f1f"; /* Crítico */
  };

  const dataFormatada = new Date().toLocaleDateString("pt-PT", {
    weekday: "long", day: "numeric", month: "long", year: "numeric",
  });

  const indicadores = r.indicadores || {};
  const estado = r.indice_seca?.estado || "—";
  const corBadge = corEstadoPDF(estado);

  const blocoPrevisao = (titulo, d) => `
    <div style="flex:1;background:#f8fafc;border-radius:10px;padding:14px 16px;">
      <div style="font-weight:700;font-size:13px;margin-bottom:8px;color:#334155;">${titulo}</div>
      <div style="font-size:12px;color:#64748b;line-height:1.8;">
        📈 Agravamento: <b>${d.agravamento}</b><br>
        📉 Melhoria: <b>${d.melhoria}</b><br>
        🌾 Risco agrícola: <b>${d.risco_agricola}</b>
      </div>
    </div>`;

  const previsoesHtml = p ? `
    <h2 style="font-size:15px;font-weight:700;color:#1e293b;margin:22px 0 10px;">Previsões de Seca</h2>
    <div style="display:flex;gap:10px;">
      ${blocoPrevisao("Previsão 7 dias", p.dias_7)}
      ${blocoPrevisao("Previsão 15 dias", p.dias_15)}
      ${blocoPrevisao("Previsão 30 dias", p.dias_30)}
    </div>` : "";

  const html = `
    <div style="font-family:'Segoe UI',Arial,sans-serif;color:#1e293b;padding:32px 36px;max-width:740px;margin:0 auto;">

      <!-- Cabeçalho -->
      <div style="display:flex;align-items:center;justify-content:space-between;border-bottom:2px solid #e2e8f0;padding-bottom:16px;margin-bottom:20px;">
        <div>
          <div style="font-size:26px;font-weight:800;color:#1e293b;letter-spacing:-0.5px;">ARIDIA</div>
          <div style="font-size:11px;color:#64748b;margin-top:2px;">Monitorização de Seca — Relatório Automático</div>
        </div>
        <div style="text-align:right;font-size:11px;color:#94a3b8;">
          ${dataFormatada}<br>
          Dados: Copernicus CEMS
        </div>
      </div>

      <!-- Região + CDI -->
      <div style="display:flex;align-items:flex-start;gap:20px;margin-bottom:20px;">
        <div style="flex:1;">
          <div style="font-size:19px;font-weight:700;">📍 ${r.regiao}</div>
          <div style="font-size:12px;color:#64748b;margin-top:4px;">🕒 Atualizado: ${r.ultima_atualizacao}</div>
          <div style="margin-top:12px;font-size:13px;color:#334155;line-height:1.6;">${r.resumo_inteligente}</div>
        </div>
        <div style="text-align:center;background:#f1f5f9;border-radius:14px;padding:16px 22px;min-width:110px;">
          <div style="font-size:11px;color:#64748b;font-weight:600;margin-bottom:4px;">CDI</div>
          <div style="font-size:34px;font-weight:800;color:#1e293b;">${r.indice_seca?.valor}</div>
          <div style="display:inline-block;background:${corBadge};color:#fff;border-radius:20px;padding:3px 12px;font-size:11px;font-weight:700;margin-top:4px;">${estado}</div>
        </div>
      </div>

      <!-- Indicadores -->
      <h2 style="font-size:15px;font-weight:700;color:#1e293b;margin:0 0 10px;">Indicadores Climáticos</h2>
      <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-bottom:20px;">
        ${[
          ["💧 Precipitação",    indicadores.precipitacao],
          ["💦 Humidade do Solo", indicadores.humidade_solo],
          ["🌡️ Temperatura",    indicadores.temperatura],
          ["🌊 Reservatórios",  indicadores.reservatorios],
          ["❄️ SPI",            indicadores.spi],
          ["🌿 Impacto Agrícola", indicadores.impacto_agricola],
        ].map(([label, val]) => `
          <div style="background:#f8fafc;border-radius:10px;padding:12px 14px;">
            <div style="font-size:11px;color:#64748b;margin-bottom:4px;">${label}</div>
            <div style="font-size:18px;font-weight:700;color:#1e293b;">${val || "—"}</div>
          </div>`).join("")}
      </div>

      ${previsoesHtml}

      <!-- Rodapé -->
      <div style="margin-top:28px;padding-top:12px;border-top:1px solid #e2e8f0;font-size:10px;color:#94a3b8;">
        Gerado pela ARIDIA · Fonte: Copernicus Emergency Management Service (CEMS) Drought Observatory ·
        Os dados de seca são fornecidos pela União Europeia e estão sujeitos às condições de uso do Copernicus.
      </div>
    </div>`;

  /* Elemento temporário fora do viewport */
  const el = document.createElement("div");
  el.innerHTML = html;
  el.style.position = "absolute";
  el.style.left = "-9999px";
  document.body.appendChild(el);

  const nomeFicheiro = `ARIDIA_${(r.regiao || "relatorio").replace(/[^a-zA-Z0-9]/g, "_")}_${new Date().toISOString().slice(0,10)}.pdf`;

  html2pdf()
    .set({
      margin:      [8, 8, 8, 8],
      filename:    nomeFicheiro,
      image:       { type: "jpeg", quality: 0.97 },
      html2canvas: { scale: 2, useCORS: true },
      jsPDF:       { unit: "mm", format: "a4", orientation: "portrait" },
    })
    .from(el)
    .save()
    .finally(() => document.body.removeChild(el));
}

/* ---------------------------
  Inicialização
---------------------------- */
async function init() {
  loadTheme();
  goToSlide(0);

  renderRegions(REGIOES_LISTA);

  regionSearch.addEventListener("input", (e) => {
    renderRegions(REGIOES_LISTA, e.target.value);
  });

  await Promise.all([carregarResumo("Vila Real"), carregarGraficos(), carregarPrevisoes()]);
  carregarComparacao();

  if (filtroPeriodo) {
    filtroPeriodo.addEventListener("change", () => {
      carregarGraficos();
    });
  }

  /* ── Botão Exportar PDF ── */
  const exportPdfBtn = document.getElementById("exportPdfBtn");
  if (exportPdfBtn) exportPdfBtn.addEventListener("click", gerarPDF);

  /* ── Botão 📍 Minha Localização (location.js) ── */
  const locBtn = document.getElementById("locBtn");
  if (locBtn) {
    locBtn.addEventListener("click", async () => {
      /* Feedback visual no botão */
      locBtn.classList.add("ativo");

      /* Abrir mapa se estiver fechado */
      if (mapOverlay.classList.contains("hidden")) {
        await openMap();
        /* Aguardar inicialização do mapa */
        await new Promise((r) => setTimeout(r, 700));
      }

      /* Chamar função de geolocalização definida em location.js */
      if (typeof getUserLocation === "function" && currentMap) {
        getUserLocation(currentMap);
      }

      /* Remover destaque do botão após 2 s */
      setTimeout(() => locBtn.classList.remove("ativo"), 2000);
    });
  }

}

init();
