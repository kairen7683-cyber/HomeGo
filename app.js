const API_BASE = 'https://hub.chemplantstudio.com';

const DEFAULT_DESTS = {
  dongtan_home: {
    id: 'dongtan_home',
    label: '집',
    emoji: '🏠',
    country: 'KR',
    lat: 37.209884,
    lng: 127.072195,
    name: '예당마을 롯데캐슬',
    address: '경기도 화성시 동탄반석로 231 예당마을 롯데캐슬',
    address_short: '경기도 화성시 동탄반석로 231',
    nearby_hint: '예당마을 롯데캐슬 · 서동탄역 / 동탄역 인근',
  },
  swu: {
    id: 'swu',
    label: '서울여대',
    emoji: '🎓',
    country: 'KR',
    lat: 37.626145,
    lng: 127.093020,
    name: '서울여자대학교',
    address: '서울 노원구 화랑로 621 서울여자대학교',
    address_short: '서울 노원구 화랑로 621',
    nearby_hint: '6호선 화랑대역 / 태릉입구역 인근',
  },
  dku_jukjeon: {
    id: 'dku_jukjeon',
    label: '단국대 죽전',
    emoji: '🎓',
    country: 'KR',
    lat: 37.323461,
    lng: 127.125506,
    name: '단국대학교 죽전캠퍼스',
    address: '경기 용인시 수지구 죽전로 152 단국대학교 죽전캠퍼스',
    address_short: '경기 용인시 수지구 죽전로 152',
    nearby_hint: '수인분당선 죽전역 인근 · 정문 기준',
  },
};

let state = {
  destId: 'dongtan_home',
  dests: { ...DEFAULT_DESTS },
  kakaoJsKey: '',
  kakaoReady: false,
  useKakao: false,
  myLat: null,
  myLng: null,
  myAddress: '',
  nearby: [],
  routes: [],
  who: localStorage.getItem('homego_who') || '첫째',
  gtxDayType: null,
  gtxShowFull: false,
  gtxDataCache: null,
  selectedTrainTime: null,
  homeBusFilter: 'smart', // smart | gtx | seoul | by_stop
  homeBusCache: null,
  guseongTransferCache: null,
  returnTripCache: null,
  returnOrigin: 'auto', // auto | dku | swu | dongtan_stn
  mapCollapsed: localStorage.getItem('homego_map_collapsed') === '1',
  focusStop: null, // { lat, lng, name, route }
};

let leafletMap = null;
let leafletLayers = [];
let kakaoMap = null;
let kakaoOverlays = [];
let kakaoPolyline = null;

function showToast(msg, ms = 2400) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.add('hidden'), ms);
}

function getDest() {
  return state.dests[state.destId] || DEFAULT_DESTS.dongtan_home;
}

function haversineKm(lat1, lng1, lat2, lng2) {
  const R = 6371;
  const toRad = (v) => (v * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
}

function setEngineLabel(txt) {
  const el = document.getElementById('mapEngineLabel');
  if (el) el.textContent = txt;
}

function loadKakaoSdk(key) {
  return new Promise((resolve) => {
    if (!key) return resolve(false);
    if (window.kakao && window.kakao.maps) return resolve(true);
    const s = document.createElement('script');
    s.src = `https://dapi.kakao.com/v2/maps/sdk.js?appkey=${encodeURIComponent(key)}&autoload=false&libraries=services`;
    s.async = true;
    const timer = setTimeout(() => resolve(false), 5000);
    s.onload = () => {
      clearTimeout(timer);
      if (window.kakao && window.kakao.maps) {
        window.kakao.maps.load(() => resolve(true));
      } else {
        resolve(false);
      }
    };
    s.onerror = () => {
      clearTimeout(timer);
      resolve(false);
    };
    document.head.appendChild(s);
  });
}

function initLeaflet() {
  if (leafletMap) return;
  const dest = getDest();
  leafletMap = L.map('leafletMap', { zoomControl: false }).setView([dest.lat, dest.lng], 14);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; OpenStreetMap',
  }).addTo(leafletMap);
}

function initKakao() {
  if (!state.kakaoReady || kakaoMap) return;
  const dest = getDest();
  const container = document.getElementById('kakaoMap');
  kakaoMap = new window.kakao.maps.Map(container, {
    center: new window.kakao.maps.LatLng(dest.lat, dest.lng),
    level: 5,
  });
}

function renderMap() {
  const shouldUseKakao = state.kakaoReady;
  state.useKakao = shouldUseKakao;

  const kEl = document.getElementById('kakaoMap');
  const lEl = document.getElementById('leafletMap');

  if (shouldUseKakao) {
    kEl.classList.remove('hidden');
    lEl.classList.add('hidden');
    initKakao();
    setEngineLabel('카카오맵 · 실시간 GPS');
    renderKakaoMarkers();
  } else {
    kEl.classList.add('hidden');
    lEl.classList.remove('hidden');
    initLeaflet();
    setTimeout(() => leafletMap && leafletMap.invalidateSize(), 60);
    setEngineLabel('지도 · OpenStreetMap');
    renderLeafletMarkers();
  }
}

function renderKakaoMarkers() {
  if (!kakaoMap) return;
  kakaoOverlays.forEach((o) => o.setMap(null));
  kakaoOverlays = [];
  if (kakaoPolyline) {
    kakaoPolyline.setMap(null);
    kakaoPolyline = null;
  }

  const dest = getDest();
  const bounds = new window.kakao.maps.LatLngBounds();

  const homePos = new window.kakao.maps.LatLng(dest.lat, dest.lng);
  const homeOverlay = new window.kakao.maps.CustomOverlay({
    position: homePos,
    content: `<div class="home-pin">${dest.label}</div>`,
    yAnchor: 1.15,
  });
  homeOverlay.setMap(kakaoMap);
  kakaoOverlays.push(homeOverlay);
  bounds.extend(homePos);

  if (state.myLat != null && state.myLng != null) {
    const mePos = new window.kakao.maps.LatLng(state.myLat, state.myLng);
    const meOverlay = new window.kakao.maps.CustomOverlay({
      position: mePos,
      content: `<div class="me-dot" title="내 위치"></div>`,
      yAnchor: 0.5,
    });
    meOverlay.setMap(kakaoMap);
    kakaoOverlays.push(meOverlay);
    bounds.extend(mePos);

    kakaoPolyline = new window.kakao.maps.Polyline({
      path: [mePos, homePos],
      strokeWeight: 4,
      strokeColor: '#2563eb',
      strokeOpacity: 0.65,
      strokeStyle: 'shortdash',
    });
    kakaoPolyline.setMap(kakaoMap);
  }

  state.nearby.slice(0, 4).forEach((st) => {
    if (!st.lat || !st.lng) return;
    const p = new window.kakao.maps.LatLng(st.lat, st.lng);
    const ov = new window.kakao.maps.CustomOverlay({
      position: p,
      content: `<div style="background:#fff;border:1.5px solid #2563eb;border-radius:999px;padding:2px 7px;font-size:10.5px;font-weight:800;color:#1e3a8a;box-shadow:0 2px 6px rgba(0,0,0,.15);white-space:nowrap;">${st.name.slice(0, 11)}</div>`,
      yAnchor: 1.2,
    });
    ov.setMap(kakaoMap);
    kakaoOverlays.push(ov);
  });

  if (state.focusStop && state.focusStop.lat && state.focusStop.lng) {
    const fp = new window.kakao.maps.LatLng(state.focusStop.lat, state.focusStop.lng);
    const lbl = state.focusStop.route
      ? `${state.focusStop.name || '정류장'} · ${state.focusStop.route}번 탑승`
      : `${state.focusStop.name || '선택한 정류장'}`;
    const fov = new window.kakao.maps.CustomOverlay({
      position: fp,
      content: `<div class="focus-stop-pin"><div class="focus-stop-bubble">${lbl}</div><div class="focus-stop-stem"></div><div class="focus-stop-dot"></div></div>`,
      yAnchor: 0.92,
      zIndex: 999,
    });
    fov.setMap(kakaoMap);
    kakaoOverlays.push(fov);
    kakaoMap.setCenter(fp);
    kakaoMap.setLevel(2);
    return;
  }

  if (state.myLat != null) {
    const km = haversineKm(state.myLat, state.myLng, dest.lat, dest.lng);
    if (km < 90) {
      kakaoMap.setBounds(bounds, 48, 30, 30, 30);
    } else {
      kakaoMap.setCenter(new window.kakao.maps.LatLng(state.myLat, state.myLng));
      kakaoMap.setLevel(4);
    }
  } else {
    kakaoMap.setCenter(homePos);
    kakaoMap.setLevel(4);
  }
}

function renderLeafletMarkers() {
  if (!leafletMap) return;
  leafletLayers.forEach((l) => leafletMap.removeLayer(l));
  leafletLayers = [];

  const dest = getDest();
  const pts = [[dest.lat, dest.lng]];

  const homeIcon = L.divIcon({
    className: '',
    html: `<div class="home-pin">${dest.label}</div>`,
    iconSize: [96, 26],
    iconAnchor: [48, 26],
  });
  leafletLayers.push(L.marker([dest.lat, dest.lng], { icon: homeIcon }).addTo(leafletMap));

  if (state.myLat != null && state.myLng != null) {
    pts.push([state.myLat, state.myLng]);
    const meIcon = L.divIcon({
      className: '',
      html: `<div class="me-dot"></div>`,
      iconSize: [16, 16],
      iconAnchor: [8, 8],
    });
    leafletLayers.push(L.marker([state.myLat, state.myLng], { icon: meIcon }).addTo(leafletMap));

    const km = haversineKm(state.myLat, state.myLng, dest.lat, dest.lng);
    if (km < 120) {
      const line = L.polyline([[state.myLat, state.myLng], [dest.lat, dest.lng]], {
        color: '#2563eb', weight: 4, opacity: 0.65, dashArray: '7 7',
      }).addTo(leafletMap);
      leafletLayers.push(line);
      leafletMap.fitBounds(pts, { padding: [42, 42] });
    } else {
      leafletMap.setView([dest.lat, dest.lng], 15);
    }
  } else {
    leafletMap.setView([dest.lat, dest.lng], 15);
  }

  state.nearby.slice(0, 4).forEach((st) => {
    if (!st.lat || !st.lng) return;
    const ic = L.divIcon({
      className: '',
      html: `<div style="background:#fff;border:1.5px solid #2563eb;border-radius:999px;padding:2px 7px;font-size:10.5px;font-weight:800;color:#1e3a8a;box-shadow:0 2px 6px rgba(0,0,0,.15);white-space:nowrap;">${st.name.slice(0, 11)}</div>`,
    });
    leafletLayers.push(L.marker([st.lat, st.lng], { icon: ic }).addTo(leafletMap));
  });

  if (state.focusStop && state.focusStop.lat && state.focusStop.lng) {
    const lbl = state.focusStop.route
      ? `${state.focusStop.name || '정류장'} · ${state.focusStop.route}번 탑승`
      : `${state.focusStop.name || '선택한 정류장'}`;
    const fic = L.divIcon({
      className: '',
      html: `<div class="focus-stop-pin"><div class="focus-stop-bubble">${lbl}</div><div class="focus-stop-stem"></div><div class="focus-stop-dot"></div></div>`,
      iconSize: [180, 50],
      iconAnchor: [90, 44],
    });
    leafletLayers.push(L.marker([state.focusStop.lat, state.focusStop.lng], { icon: fic, zIndexOffset: 1000 }).addTo(leafletMap));
    leafletMap.setView([state.focusStop.lat, state.focusStop.lng], 17, { animate: true });
  }
}

function focusStopOnMap({ lat, lng, name = '', route = '' }) {
  if (!lat || !lng) return;
  state.focusStop = { lat: Number(lat), lng: Number(lng), name, route };
  if (state.mapCollapsed) {
    state.mapCollapsed = false;
    localStorage.setItem('homego_map_collapsed', '0');
    applyMapCollapsedUI();
  } else {
    renderMap();
  }
  try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch (_) {}
  const msg = route ? `${name || '정류장'} (${route}번 탑승 위치)` : `${name || '정류장'} 위치를 표시했습니다`;
  showToast(msg);
}

function panToCoord(lat, lng) {
  if (state.useKakao && kakaoMap) {
    kakaoMap.panTo(new window.kakao.maps.LatLng(lat, lng));
    kakaoMap.setLevel(3);
  } else if (leafletMap) {
    leafletMap.setView([lat, lng], 16, { animate: true });
  }
}

function applyMapCollapsedUI() {
  const wrap = document.getElementById('mapWrap');
  const lbl = document.getElementById('btnToggleMapLabel');
  const btn = document.getElementById('btnToggleMap');
  if (!wrap) return;
  wrap.classList.toggle('hidden', state.mapCollapsed);
  if (lbl) lbl.textContent = state.mapCollapsed ? '지도 펼치기' : '지도 접기';
  if (btn) btn.classList.toggle('is-active', state.mapCollapsed);
  if (!state.mapCollapsed) {
    setTimeout(() => {
      if (state.useKakao && kakaoMap) {
        try { kakaoMap.relayout(); renderKakaoMarkers(); } catch (_) {}
      } else if (leafletMap) {
        try { leafletMap.invalidateSize(); renderLeafletMarkers(); } catch (_) {}
      }
    }, 60);
  }
}

function updateDestUI() {
  const dest = getDest();
  document.querySelectorAll('.dest-tab').forEach((b) => {
    b.classList.toggle('active', b.dataset.dest === state.destId);
  });
  document.getElementById('destHint').textContent = `목적지: ${dest.address}`;
  document.getElementById('kakaoBtnLabel').textContent = `카카오맵으로 ${dest.label} 가기`;
  if (state.myLat != null) {
    const km = haversineKm(state.myLat, state.myLng, dest.lat, dest.lng);
    document.getElementById('distBadge').textContent =
      km < 1 ? `${Math.round(km * 1000)}m` : `약 ${km.toFixed(1)}km`;
  }
  renderMap();
  const isHomeTab = state.destId === 'dongtan_home';
  state.selectedTrainTime = null;
  state.focusStop = null;
  const homeCard = document.getElementById('homeBusCard');
  const retCard = document.getElementById('returnBusCard');
  if (homeCard) homeCard.classList.toggle('hidden', isHomeTab);
  if (retCard) retCard.classList.toggle('hidden', !isHomeTab);

  if (isHomeTab) {
    fetchReturnTrip();
  } else {
    fetchHomeBuses();
    fetchGuseongTransfer();
  }
  fetchGtxGuide();
}

function renderReturnTripUI() {
  const autoCard = document.getElementById('guseongAutoCard');
  const autoTitle = document.getElementById('guseongAutoTitle');
  const autoBadge = document.getElementById('guseongAutoBadge');
  const autoSub = document.getElementById('guseongAutoSub');
  const autoList = document.getElementById('guseongAutoList');
  const listEl = document.getElementById('returnBusList');
  const subEl = document.getElementById('returnBusSub');
  const inlineBox = document.getElementById('gtxGuseongInline');

  const d = state.returnTripCache;
  if (!d || !d.ok || state.destId !== 'dongtan_home') return;

  const activeOrig = state.returnOrigin === 'auto' ? (d.active_origin || 'dku') : state.returnOrigin;
  document.querySelectorAll('#returnOriginTabs .bus-pill-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.rorigin === activeOrig);
  });

  // 1) Auto-promote green card at TOP when riding GTX-A into 동탄역 (<= 3.2km from 동탄역 & not at home)
  const dtBuses = Array.isArray(d.dongtan_stn_buses) ? d.dongtan_stn_buses : [];
  if (autoCard && d.near_dongtan_stn) {
    autoCard.classList.remove('hidden');
    if (autoTitle) autoTitle.textContent = '동탄역 도착 환승 버스 (예당마을 집 방면)';
    if (autoBadge) {
      const dm = d.dist_dongtan_stn_m;
      autoBadge.textContent = `${dm != null ? (dm < 1000 ? dm + 'm' : (dm / 1000).toFixed(1) + 'km') : '근접'} · 자동 전환`;
    }
    if (autoSub) autoSub.textContent = `동탄역(동측) 집 방면 실시간 도착 · ${d.updated_at} 기준`;
    if (autoList) {
      const shown = dtBuses.filter((b) => b.has_arrival).slice(0, 5);
      autoList.innerHTML = (shown.length ? shown : dtBuses.slice(0, 4)).map(renderBusRowHtml).join('');
    }
  } else if (autoCard && state.destId === 'dongtan_home') {
    autoCard.classList.add('hidden');
  }

  // 2) Render main return-trip bus card for selected origin (단국대 / 서울여대 / 동탄역)
  if (listEl) {
    let buses = [];
    let note = '';
    if (activeOrig === 'dku') {
      buses = Array.isArray(d.dku_buses) ? d.dku_buses : [];
      note = `단국대 교내(502 구성역) · 정문(24/59 죽전역 · 720-3 동탄 직행) · ${d.updated_at} 기준`;
    } else if (activeOrig === 'swu') {
      buses = Array.isArray(d.swu_buses) ? d.swu_buses : [];
      note = `서울여대 정문 → 화랑대역·태릉입구역(7호선→수서 GTX) · ${d.updated_at} 기준 (학교 무료셔틀 병행)`;
    } else {
      buses = dtBuses;
      note = `동탄역(동측) → 예당마을·롯데캐슬 집 방면 · ${d.updated_at} 기준`;
    }
    if (subEl) subEl.textContent = note;
    listEl.innerHTML = buses.length
      ? buses.slice(0, 7).map(renderBusRowHtml).join('')
      : `<div style="font-size:12px; color:#64748b; padding:6px 2px;">현재 운행 중인 도착정보가 없습니다.</div>`;
    listEl.querySelectorAll('.bus-row[data-route]').forEach((row) => {
      row.addEventListener('click', () => {
        openBusRouteModal({
          route: row.dataset.route,
          stopId: row.dataset.sid || '',
          stopName: row.dataset.sname || '',
          stopLat: parseFloat(row.dataset.slat) || null,
          stopLng: parseFloat(row.dataset.slng) || null,
        });
      });
    });
  }

  // 3) Inline 동탄역 → 집 live bus strip inside the return GTX-A card
  if (inlineBox && state.destId === 'dongtan_home') {
    const pickDt = dtBuses.filter((b) => b.has_arrival).slice(0, 4);
    const listDt = pickDt.length ? pickDt : dtBuses.slice(0, 3);
    const mkRow = (b) => {
      const soon = b.has_arrival && b.arrival_sec <= 300;
      return `
        <div class="transfer-mini-row">
          <div style="display:flex; align-items:center; gap:6px; min-width:0;">
            <span class="bus-no is-purple" style="min-width:48px; font-size:11.5px; padding:2px 6px;">${b.route}</span>
            <div style="min-width:0;">
              <div style="font-weight:800; color:#0f172a; font-size:11.5px;">동탄역(동측)</div>
              <div style="font-size:10px; color:#475569; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">→ ${b.dest_label}</div>
            </div>
          </div>
          <div style="text-align:right; flex-shrink:0;">
            <div style="font-weight:900; font-size:12px; color:${soon ? '#dc2626' : '#065f46'};">${b.arrival_text}</div>
            ${b.stops_away != null ? `<div style="font-size:9.5px; color:#64748b;">${b.stops_away}전</div>` : ''}
          </div>
        </div>`;
    };
    inlineBox.innerHTML = `
      <div class="transfer-mini-box">
        <div class="transfer-mini-head">
          <span>동탄역 하차 후 집 가는 실시간 버스 (${d.updated_at})</span>
          <span style="font-size:10px; font-weight:700; color:#047857;">동탄역 접근 시 상단 자동 표시</span>
        </div>
        <div class="transfer-mini-grid">${listDt.map(mkRow).join('')}</div>
      </div>`;
  }
}

async function fetchReturnTrip(forceRefresh = false) {
  if (state.destId !== 'dongtan_home') return;
  const qs = new URLSearchParams({ origin: state.returnOrigin });
  if (state.myLat != null && state.myLng != null) {
    qs.set('lat', state.myLat.toFixed(6));
    qs.set('lng', state.myLng.toFixed(6));
  }
  if (forceRefresh) qs.set('refresh', 'true');
  try {
    const res = await fetch(`${API_BASE}/api/homego/return-trip?${qs.toString()}`);
    if (!res.ok) return;
    state.returnTripCache = await res.json();
    renderReturnTripUI();
    if (state.selectedTrainTime) renderTrainBusPlanner();
  } catch (_) {}
}

function renderGuseongTransferUI() {
  const autoCard = document.getElementById('guseongAutoCard');
  const autoTitle = document.getElementById('guseongAutoTitle');
  const autoBadge = document.getElementById('guseongAutoBadge');
  const autoSub = document.getElementById('guseongAutoSub');
  const autoList = document.getElementById('guseongAutoList');
  const inlineBox = document.getElementById('gtxGuseongInline');

  const d = state.guseongTransferCache;
  if (!d || !d.ok) {
    if (autoCard) autoCard.classList.add('hidden');
    return;
  }

  const gBuses = Array.isArray(d.guseong_buses) ? d.guseong_buses : [];
  const jBuses = Array.isArray(d.jukjeon_buses) ? d.jukjeon_buses : [];
  const isDku = state.destId === 'dku_jukjeon';

  // 1) Auto-promote banner at the VERY TOP when GPS approaches 구성역 (<= 3.2km) or 죽전역 (<= 1.6km)
  if (autoCard && isDku && d.auto_triggered) {
    autoCard.classList.remove('hidden');
    const useJukjeon = d.near_jukjeon && (!d.near_guseong || (d.dist_jukjeon_m != null && d.dist_jukjeon_m < d.dist_guseong_m));
    const list = useJukjeon ? jBuses : gBuses;
    if (autoTitle) autoTitle.textContent = useJukjeon ? '죽전역 환승 버스 (단국대 방면)' : '구성역 도착 환승 버스 (단국대 방면)';
    if (autoBadge) {
      const distTxt = useJukjeon
        ? `죽전역 ${d.dist_jukjeon_m < 1000 ? d.dist_jukjeon_m + 'm' : (d.dist_jukjeon_m / 1000).toFixed(1) + 'km'}`
        : `구성역 ${d.dist_guseong_m < 1000 ? d.dist_guseong_m + 'm' : (d.dist_guseong_m / 1000).toFixed(1) + 'km'}`;
      autoBadge.textContent = `${distTxt} · 자동 전환`;
    }
    if (autoSub) {
      autoSub.textContent = useJukjeon
        ? `죽전역 1번출구 실시간 도착 · ${d.updated_at} 기준 (3번출구 무료 셔틀 병행)`
        : `구성역 3번출구(연원마을) 실시간 도착 · ${d.updated_at} 기준`;
    }
    if (autoList) {
      const shown = list.filter((b) => b.has_arrival || b.route === '502' || b.route === '24').slice(0, 5);
      autoList.innerHTML = shown.map(renderBusRowHtml).join('');
      autoList.querySelectorAll('.bus-row[data-route]').forEach((row) => {
        row.addEventListener('click', () => {
          openBusRouteModal({
            route: row.dataset.route,
            stopId: row.dataset.sid || '',
            stopName: row.dataset.sname || '',
            stopLat: parseFloat(row.dataset.slat) || null,
            stopLng: parseFloat(row.dataset.slng) || null,
          });
        });
      });
    }
  } else if (autoCard) {
    autoCard.classList.add('hidden');
  }

  // 2) Always render ONLY direct (no-transfer) 구성역 -> 단국대 buses in the main strip; keep 죽전역 transfer collapsed
  if (inlineBox && isDku) {
    const campusDirect = gBuses.filter((b) => b.route === '502');
    const gateDirect = gBuses.filter((b) => b.route !== '502' && b.has_arrival).slice(0, 4);
    const pickG = [...campusDirect, ...gateDirect];
    const pickJ = jBuses.filter((b) => b.has_arrival || b.route === '24').slice(0, 3);
    const mkRow = (b) => {
      const soon = b.has_arrival && b.arrival_sec <= 300;
      const isCampus = b.route === '502' || b.route === '24' || b.route === '720-3';
      return `
        <div class="transfer-mini-row" style="cursor:pointer;" data-route="${b.route}" data-sid="${b.stop_id || ''}" data-slat="${b.stop_lat || ''}" data-slng="${b.stop_lng || ''}" data-sname="${b.stop_short || ''}">
          <div style="display:flex; align-items:center; gap:6px; min-width:0;">
            <span class="bus-no ${isCampus ? 'is-blue' : ''}" style="min-width:48px; font-size:11.5px; padding:2px 6px;">${b.route}</span>
            <div style="min-width:0;">
              <div style="font-weight:800; color:#0f172a; font-size:11.5px;">${b.stop_short}${b.route === '502' ? ' · 교내 직행' : ' · 환승 없음'}</div>
              <div style="font-size:10px; color:#475569; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${b.dest_label}</div>
            </div>
          </div>
          <div style="text-align:right; flex-shrink:0;">
            <div style="font-weight:900; font-size:12px; color:${soon ? '#dc2626' : '#065f46'};">${b.arrival_text}</div>
            ${b.stops_away != null ? `<div style="font-size:9.5px; color:#64748b;">${b.stops_away}전</div>` : ''}
          </div>
        </div>`;
    };
    const distInfo = d.dist_guseong_m != null
      ? `구성역 ${(d.dist_guseong_m / 1000).toFixed(1)}km · 탭하면 노선`
      : '구성역 3번출구 · 탭하면 노선';
    const jukjeonDetails = pickJ.length
      ? `<details style="margin-top:7px;">
           <summary style="font-size:10.5px; font-weight:800; color:#475569; cursor:pointer;">죽전역 환승 시 (수인분당선 2정거장 → 24·720-3·59번)</summary>
           <div class="transfer-mini-grid" style="margin-top:5px;">${pickJ.map(mkRow).join('')}</div>
         </details>`
      : '';
    inlineBox.innerHTML = `
      <div class="transfer-mini-box">
        <div class="transfer-mini-head">
          <span>구성역 → 단국대 직행 버스 (${d.updated_at})</span>
          <span style="font-size:10px; font-weight:700; color:#047857;">${distInfo}</span>
        </div>
        <div style="font-size:10.5px; color:#065f46; margin-bottom:5px; line-height:1.35;">
          교내 직행은 <strong>502번</strong> 유일 · <strong>68·27·29·57-2·116-3·820번</strong>은 단국대입구(6정거장) 직행
        </div>
        <div class="transfer-mini-grid">
          ${pickG.map(mkRow).join('')}
        </div>
        ${jukjeonDetails}
      </div>`;
    inlineBox.querySelectorAll('.transfer-mini-row[data-route]').forEach((row) => {
      row.addEventListener('click', () => {
        openBusRouteModal({
          route: row.dataset.route,
          stopId: row.dataset.sid || '',
          stopName: row.dataset.sname || '',
          stopLat: parseFloat(row.dataset.slat) || null,
          stopLng: parseFloat(row.dataset.slng) || null,
        });
      });
    });
  }
}

async function fetchGuseongTransfer(forceRefresh = false) {
  if (state.destId !== 'dku_jukjeon') {
    const autoCard = document.getElementById('guseongAutoCard');
    if (autoCard) autoCard.classList.add('hidden');
    return;
  }
  const qs = new URLSearchParams();
  if (state.myLat != null && state.myLng != null) {
    qs.set('lat', state.myLat.toFixed(6));
    qs.set('lng', state.myLng.toFixed(6));
  }
  if (forceRefresh) qs.set('refresh', 'true');
  try {
    const res = await fetch(`${API_BASE}/api/homego/guseong-transfer?${qs.toString()}`);
    if (!res.ok) return;
    state.guseongTransferCache = await res.json();
    if (state.destId === 'dongtan_home') renderReturnTripUI();
    else renderGuseongTransferUI();
  } catch (_) {}
}

function busColorClass(b) {
  const tags = b.tags || [];
  if (tags.includes('gtx')) return 'is-purple';
  if (tags.includes('dku')) return 'is-blue';
  if (tags.includes('seoul')) return 'is-red';
  return '';
}

function renderBusRowHtml(b) {
  const soon = b.has_arrival && typeof b.arrival_sec === 'number' && b.arrival_sec <= 300;
  const metaParts = [];
  if (b.stops_away != null) metaParts.push(`${b.stops_away}정거장 전`);
  if (b.seat_text) metaParts.push(b.seat_text);
  const nextLine = b.next_arrival_text
    ? `다음 ${b.next_arrival_text}${b.next_seat_text ? ' · ' + b.next_seat_text : ''}`
    : (b.has_arrival ? '' : '현재 대기/미운행');
  return `
    <div class="bus-row ${b.has_arrival ? '' : 'is-empty'}" data-route="${b.route.replace(' (출근)', '')}" data-sid="${b.stop_id || ''}" data-slat="${b.stop_lat || ''}" data-slng="${b.stop_lng || ''}" data-sname="${b.stop_short || ''}">
      <div style="display:flex; align-items:center; gap:9px; min-width:0; flex:1;">
        <span class="bus-no ${busColorClass(b)}">${b.route.replace(' (출근)', '')}</span>
        <div style="min-width:0; flex:1;">
          <div><span class="bus-stop-tag">${b.stop_short} · 도보 ${b.stop_walk_min}분</span></div>
          <div class="bus-role">→ ${b.dest_label}</div>
          ${nextLine ? `<div class="bus-next">${nextLine}</div>` : ''}
        </div>
      </div>
      <div style="flex-shrink:0;">
        <div class="bus-arr ${soon ? 'is-soon' : ''}">${b.arrival_text}</div>
        ${metaParts.length ? `<div class="bus-meta">${metaParts.join(' · ')}</div>` : ''}
      </div>
    </div>`;
}

function renderHomeBusList() {
  const listEl = document.getElementById('homeBusList');
  const subEl = document.getElementById('homeBusSub');
  const data = state.homeBusCache;
  if (!listEl || !data) return;

  document.querySelectorAll('#homeBusFilterTabs .bus-pill-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.bfilter === state.homeBusFilter);
  });

  const allBuses = Array.isArray(data.buses) ? data.buses : [];
  const stops = Array.isArray(data.stops) ? data.stops : [];
  const f = state.homeBusFilter;

  if (subEl) {
    const labelMap = {
      smart: state.destId === 'dku_jukjeon'
        ? '단국대·동탄역(GTX) 추천 버스 (버스 탭하면 실시간 노선 보기)'
        : (state.destId === 'swu' ? '강남·동탄역(GTX) 추천 버스 (버스 탭하면 실시간 노선 보기)' : '집 앞 4개 정류장 도착 빠른 순 (탭하면 노선 보기)'),
      gtx: '동탄역(GTX) 가는 버스 · 탭하면 정류장 순서·현재 위치 표시',
      seoul: '강남·서울역·판교 광역버스 · 탭하면 실시간 노선 보기',
      by_stop: '집 앞 4개 정류장별 전체 노선 · 탭하면 실시간 노선 보기',
    };
    subEl.textContent = `${labelMap[f] || ''} · ${data.updated_at || ''} 기준`;
  }

  let html = '';
  if (f === 'by_stop') {
    html = stops.map((st) => {
      const sBuses = allBuses.filter((b) => b.stop_id === st.id);
      if (!sBuses.length) return '';
      return `
        <div style="margin-top:4px; margin-bottom:2px; font-size:11.5px; font-weight:800; color:#1e3a8a; display:flex; justify-content:space-between; align-items:center;">
          <span>${st.name} (도보 ${st.walk_min}분)</span>
          <span style="font-size:10px; font-weight:600; color:#64748b;">${st.dir_note}</span>
        </div>
        ${sBuses.map(renderBusRowHtml).join('')}
      `;
    }).join('');
  } else {
    let filtered = allBuses;
    if (f === 'gtx') {
      filtered = allBuses.filter((b) => (b.tags || []).includes('gtx'));
    } else if (f === 'seoul') {
      filtered = allBuses.filter((b) => (b.tags || []).includes('seoul'));
    } else {
      // smart: tailored to active destination tab
      if (state.destId === 'dku_jukjeon') {
        filtered = allBuses.filter((b) => (b.tags || []).some((t) => t === 'gtx' || t === 'dku'));
      } else if (state.destId === 'swu') {
        filtered = allBuses.filter((b) => (b.tags || []).some((t) => t === 'seoul' || t === 'gtx'));
        const arriving = filtered.filter((b) => b.has_arrival);
        const keyGtx = filtered.filter((b) => (b.tags || []).includes('gtx'));
        const merged = [];
        const seen = new Set();
        [...arriving, ...keyGtx].forEach((b) => {
          const k = `${b.stop_id}:${b.route}`;
          if (!seen.has(k)) { seen.add(k); merged.push(b); }
        });
        filtered = merged.slice(0, 8);
      } else {
        filtered = allBuses.filter((b) => b.has_arrival).slice(0, 8);
      }
    }
    html = filtered.length
      ? filtered.map(renderBusRowHtml).join('')
      : `<div style="font-size:12px; color:#64748b; padding:6px 2px;">현재 운행 중인 도착정보가 없습니다. '정류장별 전체'를 확인해 주세요.</div>`;
  }

  listEl.innerHTML = html;
  listEl.querySelectorAll('.bus-row[data-route]').forEach((row) => {
    row.addEventListener('click', () => {
      openBusRouteModal({
        route: row.dataset.route,
        stopId: row.dataset.sid || '',
        stopName: row.dataset.sname || '',
        stopLat: parseFloat(row.dataset.slat) || null,
        stopLng: parseFloat(row.dataset.slng) || null,
      });
    });
  });
}

let routeModalState = {
  route: '',
  stopId: '',
  stopName: '',
  stopLat: null,
  stopLng: null,
  dir: 'up',
  view: 'list', // 'list' | 'map'
  fitAll: false,
  data: null,
};

let routeKakaoMap = null;
let routeKakaoItems = [];
let routeLeafletMap = null;
let routeLeafletItems = [];

function closeBusRouteModal() {
  const modal = document.getElementById('busRouteModal');
  if (modal) modal.classList.add('hidden');
}

function getActiveRouteStops() {
  const d = routeModalState.data;
  if (!d || !d.ok) return [];
  const upStops = Array.isArray(d.up_stops) ? d.up_stops : [];
  const dnStops = Array.isArray(d.down_stops) ? d.down_stops : [];
  return (routeModalState.dir === 'down' && dnStops.length) ? dnStops : upStops;
}

function applyRouteViewTabUI() {
  const bodyEl = document.getElementById('routeModalBody');
  const mapWrap = document.getElementById('routeModalMapWrap');
  const isMap = routeModalState.view === 'map';
  document.querySelectorAll('#busRouteModal .route-view-tab[data-rview]').forEach((b) => {
    b.classList.toggle('active', b.dataset.rview === routeModalState.view);
  });
  if (bodyEl) bodyEl.classList.toggle('hidden', isMap);
  if (mapWrap) mapWrap.classList.toggle('hidden', !isMap);
  if (isMap) {
    setTimeout(() => renderBusRouteMap(routeModalState.fitAll), 60);
  }
}

function renderBusRouteMap(fitAll = false) {
  routeModalState.fitAll = Boolean(fitAll);
  const stops = getActiveRouteStops().filter((s) => typeof s.lat === 'number' && typeof s.lng === 'number');
  const legendEl = document.getElementById('routeMapLegend');
  const kEl = document.getElementById('routeKakaoMap');
  const lEl = document.getElementById('routeLeafletMap');
  if (!stops.length) {
    if (legendEl) legendEl.textContent = '좌표가 있는 정류장 정보가 없습니다.';
    return;
  }

  // Pick focus slice: boarding stop +- 10 stops (or all stops if fitAll)
  const bIdx = stops.findIndex((s) => s.is_board_stop);
  let focusSlice = stops;
  if (!fitAll && bIdx >= 0) {
    const startI = Math.max(0, bIdx - 3);
    const endI = Math.min(stops.length, bIdx + 12);
    focusSlice = stops.slice(startI, endI);
  }
  const liveCount = stops.reduce((acc, s) => acc + ((s.buses && s.buses.length) ? s.buses.length : 0), 0);
  if (legendEl) {
    legendEl.textContent = `${routeModalState.route}번 · 정류장 ${stops.length}개 · 운행 ${liveCount}대 (${fitAll ? '전체 노선' : '탑승 구간'})`;
  }

  const useKakao = Boolean(state.useKakao && window.kakao && window.kakao.maps && kEl);
  if (useKakao) {
    kEl.classList.remove('hidden');
    if (lEl) lEl.classList.add('hidden');
    if (!routeKakaoMap) {
      routeKakaoMap = new window.kakao.maps.Map(kEl, {
        center: new window.kakao.maps.LatLng(stops[0].lat, stops[0].lng),
        level: 5,
      });
    } else {
      try { routeKakaoMap.relayout(); } catch (_) {}
    }
    routeKakaoItems.forEach((it) => { try { it.setMap(null); } catch (_) {} });
    routeKakaoItems = [];

    const path = stops.map((s) => new window.kakao.maps.LatLng(s.lat, s.lng));
    const poly = new window.kakao.maps.Polyline({
      path,
      strokeWeight: 5,
      strokeColor: '#7e22ce',
      strokeOpacity: 0.85,
      strokeStyle: 'solid',
    });
    poly.setMap(routeKakaoMap);
    routeKakaoItems.push(poly);

    // Home reference pin
    const homeDest = state.dests.dongtan_home || DEFAULT_DESTS.dongtan_home;
    const hOv = new window.kakao.maps.CustomOverlay({
      position: new window.kakao.maps.LatLng(homeDest.lat, homeDest.lng),
      content: `<div class="home-pin" style="font-size:10.5px;padding:2px 7px;">집</div>`,
      yAnchor: 1.2,
      zIndex: 8,
    });
    hOv.setMap(routeKakaoMap);
    routeKakaoItems.push(hOv);

    stops.forEach((s) => {
      const pos = new window.kakao.maps.LatLng(s.lat, s.lng);
      const hasBus = s.buses && s.buses.length > 0;
      if (s.is_board_stop) {
        const ov = new window.kakao.maps.CustomOverlay({
          position: pos,
          content: `<div class="focus-stop-pin"><div class="focus-stop-bubble" style="background:#2563eb;">${s.name} · 탑승</div><div class="focus-stop-stem" style="border-top-color:#2563eb;"></div><div class="focus-stop-dot" style="background:#2563eb;"></div></div>`,
          yAnchor: 0.92,
          zIndex: 30,
        });
        ov.setMap(routeKakaoMap);
        routeKakaoItems.push(ov);
      } else if (hasBus) {
        const plate = s.buses[0].plate || '운행중';
        const ov = new window.kakao.maps.CustomOverlay({
          position: pos,
          content: `<div style="background:#059669;color:#fff;font-size:10.5px;font-weight:900;padding:3px 7px;border-radius:999px;border:2px solid #fff;box-shadow:0 3px 10px rgba(5,150,105,.45);white-space:nowrap;">버스 ${plate} · ${s.name.slice(0, 10)}</div>`,
          yAnchor: 1.2,
          zIndex: 25,
        });
        ov.setMap(routeKakaoMap);
        routeKakaoItems.push(ov);
      } else if (s.is_key_stop) {
        const ov = new window.kakao.maps.CustomOverlay({
          position: pos,
          content: `<div style="background:#fff;color:#6b21a8;font-size:10px;font-weight:800;padding:2px 6px;border-radius:999px;border:1.5px solid #a855f7;box-shadow:0 2px 6px rgba(0,0,0,.14);white-space:nowrap;">${s.name.slice(0, 12)}</div>`,
          yAnchor: 1.2,
          zIndex: 15,
        });
        ov.setMap(routeKakaoMap);
        routeKakaoItems.push(ov);
      } else {
        const dot = new window.kakao.maps.CustomOverlay({
          position: pos,
          content: `<div style="width:7px;height:7px;border-radius:50%;background:#fff;border:2px solid #7e22ce;"></div>`,
          yAnchor: 0.5,
          zIndex: 5,
        });
        dot.setMap(routeKakaoMap);
        routeKakaoItems.push(dot);
      }
    });

    const bounds = new window.kakao.maps.LatLngBounds();
    focusSlice.forEach((s) => bounds.extend(new window.kakao.maps.LatLng(s.lat, s.lng)));
    routeKakaoMap.setBounds(bounds, 46, 26, 46, 26);
    return;
  }

  // Leaflet fallback
  if (!window.L || !lEl) return;
  if (kEl) kEl.classList.add('hidden');
  lEl.classList.remove('hidden');
  if (!routeLeafletMap) {
    routeLeafletMap = L.map('routeLeafletMap', { zoomControl: false }).setView([stops[0].lat, stops[0].lng], 14);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19 }).addTo(routeLeafletMap);
  } else {
    try { routeLeafletMap.invalidateSize(); } catch (_) {}
  }
  routeLeafletItems.forEach((l) => { try { routeLeafletMap.removeLayer(l); } catch (_) {} });
  routeLeafletItems = [];

  const latlngs = stops.map((s) => [s.lat, s.lng]);
  routeLeafletItems.push(L.polyline(latlngs, { color: '#7e22ce', weight: 5, opacity: 0.85 }).addTo(routeLeafletMap));

  stops.forEach((s) => {
    const hasBus = s.buses && s.buses.length > 0;
    if (s.is_board_stop) {
      const ic = L.divIcon({
        className: '',
        html: `<div class="focus-stop-pin"><div class="focus-stop-bubble" style="background:#2563eb;">${s.name} · 탑승</div><div class="focus-stop-stem" style="border-top-color:#2563eb;"></div><div class="focus-stop-dot" style="background:#2563eb;"></div></div>`,
        iconSize: [160, 48],
        iconAnchor: [80, 44],
      });
      routeLeafletItems.push(L.marker([s.lat, s.lng], { icon: ic, zIndexOffset: 900 }).addTo(routeLeafletMap));
    } else if (hasBus) {
      const plate = s.buses[0].plate || '운행중';
      const ic = L.divIcon({
        className: '',
        html: `<div style="background:#059669;color:#fff;font-size:10.5px;font-weight:900;padding:3px 7px;border-radius:999px;border:2px solid #fff;white-space:nowrap;">버스 ${plate}</div>`,
      });
      routeLeafletItems.push(L.marker([s.lat, s.lng], { icon: ic, zIndexOffset: 800 }).addTo(routeLeafletMap));
    } else if (s.is_key_stop) {
      const ic = L.divIcon({
        className: '',
        html: `<div style="background:#fff;color:#6b21a8;font-size:10px;font-weight:800;padding:2px 6px;border-radius:999px;border:1.5px solid #a855f7;white-space:nowrap;">${s.name.slice(0, 11)}</div>`,
      });
      routeLeafletItems.push(L.marker([s.lat, s.lng], { icon: ic, zIndexOffset: 500 }).addTo(routeLeafletMap));
    } else {
      routeLeafletItems.push(L.circleMarker([s.lat, s.lng], { radius: 3.5, color: '#7e22ce', fillColor: '#fff', fillOpacity: 1, weight: 2 }).addTo(routeLeafletMap));
    }
  });
  routeLeafletMap.fitBounds(focusSlice.map((s) => [s.lat, s.lng]), { padding: [36, 36] });
}

function renderBusRouteSheet() {
  const bodyEl = document.getElementById('routeModalBody');
  const metaEl = document.getElementById('routeMetaBar');
  const tabsEl = document.getElementById('routeDirTabs');
  const titleEl = document.getElementById('routeModalTitle');
  const subEl = document.getElementById('routeModalSub');
  const d = routeModalState.data;
  if (!bodyEl || !d) return;

  if (!d.ok) {
    bodyEl.innerHTML = `<div style="font-size:12.5px; color:#dc2626; padding:20px 6px; text-align:center;">${d.error || '노선 정보를 불러오지 못했습니다.'}</div>`;
    return;
  }

  if (titleEl) titleEl.textContent = `${d.route_name}번 노선 · ${d.start_stop || ''} ↔ ${d.end_stop || ''}`;
  if (subEl) subEl.textContent = `현재 ${d.total_live_buses || 0}대 운행 중 · ${routeModalState.stopName || '탑승 정류장'} 기준`;
  if (metaEl) {
    metaEl.innerHTML = `
      <span>첫차 ${d.first_time || '-'}</span>
      <span>막차 ${d.last_time || '-'}</span>
      <span>배차 ${d.interval || '-'}</span>
      ${d.company ? `<span>${d.company}</span>` : ''}
    `;
  }

  const upStops = Array.isArray(d.up_stops) ? d.up_stops : [];
  const dnStops = Array.isArray(d.down_stops) ? d.down_stops : [];
  if (tabsEl) {
    if (upStops.length && dnStops.length) {
      tabsEl.classList.remove('hidden');
      tabsEl.innerHTML = `
        <button type="button" class="route-dir-btn ${routeModalState.dir === 'up' ? 'active' : ''}" data-rdir="up">${d.up_label || '상행'}</button>
        <button type="button" class="route-dir-btn ${routeModalState.dir === 'down' ? 'active' : ''}" data-rdir="down">${d.down_label || '하행'}</button>
      `;
      tabsEl.querySelectorAll('[data-rdir]').forEach((b) => {
        b.addEventListener('click', () => {
          routeModalState.dir = b.dataset.rdir;
          renderBusRouteSheet();
        });
      });
    } else {
      tabsEl.classList.add('hidden');
    }
  }

  const stops = routeModalState.dir === 'down' && dnStops.length ? dnStops : upStops;
  if (!stops.length) {
    bodyEl.innerHTML = `<div style="font-size:12px; color:#64748b; text-align:center; padding:24px 0;">표시할 정류장 정보가 없습니다.</div>`;
    return;
  }

  bodyEl.innerHTML = stops.map((s) => {
    const cls = s.is_board_stop ? 'is-board' : (s.is_key_stop ? 'is-key' : '');
    const pill = s.is_board_stop
      ? `<span class="rt-pill board">탑승 정류장</span>`
      : (s.is_key_stop ? `<span class="rt-pill key">주요 거점</span>` : '');
    const busesHtml = (s.buses && s.buses.length)
      ? `<div class="rt-buses">${s.buses.map((vb) => {
          const parts = [`운행 중`];
          if (vb.plate) parts.push(vb.plate);
          if (vb.seat != null) parts.push(`${vb.seat}석`);
          else if (vb.low_bus) parts.push('저상');
          return `<span class="rt-bus-tag">${parts.join(' · ')}</span>`;
        }).join('')}</div>`
      : '';
    return `
      <div class="rt-stop ${cls}" ${s.is_board_stop ? 'data-board-anchor="1"' : ''}>
        <div class="rt-rail"><span class="rt-dot"></span><span class="rt-line"></span></div>
        <div style="min-width:0; flex:1;">
          <div class="rt-name">${s.name}${pill}</div>
          <div class="rt-ars">${s.seq}번 정류장${s.ars_id ? ' · ' + s.ars_id : ''}</div>
          ${busesHtml}
        </div>
      </div>`;
  }).join('');

  // Auto-scroll right to the boarding stop so user immediately sees upcoming stops & live buses
  const anchor = bodyEl.querySelector('[data-board-anchor="1"]');
  if (anchor && routeModalState.view === 'list') {
    setTimeout(() => {
      try { anchor.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (_) {}
    }, 60);
  }
  applyRouteViewTabUI();
}

async function openBusRouteModal({ route, stopId = '', stopName = '', stopLat = null, stopLng = null }) {
  const modal = document.getElementById('busRouteModal');
  const noEl = document.getElementById('routeModalNo');
  const titleEl = document.getElementById('routeModalTitle');
  const subEl = document.getElementById('routeModalSub');
  const bodyEl = document.getElementById('routeModalBody');
  const mapBtn = document.getElementById('btnRouteShowMap');
  if (!modal || !route) return;

  const prevView = (routeModalState.route === route && routeModalState.view) ? routeModalState.view : 'list';
  routeModalState = { route, stopId, stopName, stopLat, stopLng, dir: 'up', view: prevView, fitAll: false, data: null };
  applyRouteViewTabUI();
  modal.classList.remove('hidden');
  if (noEl) noEl.textContent = route;
  if (titleEl) titleEl.textContent = `${route}번 버스 노선`;
  if (subEl) subEl.textContent = `${stopName || ''} 기준 실시간 노선 조회 중...`;
  if (mapBtn) mapBtn.classList.toggle('hidden', !(stopLat && stopLng));
  if (bodyEl) {
    bodyEl.innerHTML = `<div style="font-size:12px; color:#64748b; text-align:center; padding:28px 0;">실시간 정류장 순서와 운행 중인 버스 위치를 불러오는 중...</div>`;
  }

  try {
    const qs = new URLSearchParams({ route, stop_id: stopId, stop_name: stopName });
    const res = await fetch(`${API_BASE}/api/homego/bus-route?${qs.toString()}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    routeModalState.data = data;
    routeModalState.dir = data.active_dir || 'up';
    renderBusRouteSheet();
  } catch (e) {
    if (bodyEl) {
      bodyEl.innerHTML = `<div style="font-size:12.5px; color:#dc2626; padding:20px 6px; text-align:center;">노선 조회 실패: ${e.message || e}</div>`;
    }
  }
}

async function fetchHomeBuses(forceRefresh = false) {
  const listEl = document.getElementById('homeBusList');
  if (!listEl) return;
  try {
    const qs = new URLSearchParams({ dest: state.destId });
    if (forceRefresh) qs.set('refresh', 'true');
    const res = await fetch(`${API_BASE}/api/homego/home-buses?${qs.toString()}`);
    if (!res.ok) throw new Error('bus api error');
    state.homeBusCache = await res.json();
    renderHomeBusList();
    if (state.selectedTrainTime) renderTrainBusPlanner();
  } catch (e) {
    listEl.innerHTML = `<div style="font-size:12px; color:#64748b; padding:6px 2px;">집 앞 버스 정보를 불러오지 못했습니다. 새로고침을 눌러주세요.</div>`;
  }
}

const HOME_BUS_RIDE_MIN = {
  '208': 9,
  '7-1A': 11,
  'H12': 13,
  '200': 10,
  '709-1': 10,
  '205': 10,
  '9': 10,
  '동탄1순환 (B)': 13,
};

function getNowKstMinutes() {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Seoul',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(new Date());
    const h = parseInt((parts.find((p) => p.type === 'hour') || {}).value || '0', 10);
    const m = parseInt((parts.find((p) => p.type === 'minute') || {}).value || '0', 10);
    return (h % 24) * 60 + m;
  } catch (_) {
    const d = new Date();
    return d.getHours() * 60 + d.getMinutes();
  }
}

function formatClockMin(totalMin) {
  const m = ((Math.round(totalMin) % 1440) + 1440) % 1440;
  const hh = String(Math.floor(m / 60)).padStart(2, '0');
  const mm = String(m % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

function parseEtaTextToMin(txt) {
  if (!txt || typeof txt !== 'string') return null;
  const s = txt.trim();
  if (!s) return null;
  if (s.includes('곧 도착') || s.includes('전 정류장')) return 1;
  let total = 0;
  let matched = false;
  const hm = s.match(/(\d+)\s*시간/);
  if (hm) { total += parseInt(hm[1], 10) * 60; matched = true; }
  const mm = s.match(/(\d+)\s*분/);
  if (mm) { total += parseInt(mm[1], 10); matched = true; }
  const sm = s.match(/(\d+)\s*초/);
  if (sm) { total += parseInt(sm[1], 10) / 60; matched = true; }
  return matched ? total : null;
}

function getTrainDiffFromNow(trainTimeStr) {
  const [hhS, mmS] = String(trainTimeStr || '').split(':');
  const hh = parseInt(hhS, 10);
  const mm = parseInt(mmS, 10);
  if (Number.isNaN(hh) || Number.isNaN(mm)) return { trainMin: 0, diffMin: 0, isNextDay: false };
  const nowMin = getNowKstMinutes();
  const trainMin = hh * 60 + mm;
  let diffMin = trainMin - nowMin;
  let isNextDay = false;
  if (diffMin < -30) {
    diffMin += 1440;
    isNextDay = true;
  } else if (diffMin < 0) {
    // Within last 30 mins: treat as already departed / imminent
    diffMin = 0;
  }
  return { nowMin, trainMin, diffMin, isNextDay };
}

function findNextCatchableTrain(tt, minNeededMin) {
  const upcoming = Array.isArray(tt && tt.upcoming) ? tt.upcoming : [];
  for (const u of upcoming) {
    if (typeof u.in_min === 'number' && u.in_min >= minNeededMin) return u;
  }
  return null;
}

async function selectGtxTrain(trainTimeStr) {
  if (state.selectedTrainTime === trainTimeStr) {
    state.selectedTrainTime = null;
    renderTrainBusPlanner();
    return;
  }
  state.selectedTrainTime = trainTimeStr;

  const tt = (state.gtxDataCache && state.gtxDataCache.timetable) || {};
  const stCode = (tt.station && tt.station.code) || 'X111';

  // Ensure live bus cache is available before computing recommendations
  if (stCode === 'X111' && !state.homeBusCache) {
    renderTrainBusPlanner(true);
    try {
      const res = await fetch(`${API_BASE}/api/homego/home-buses?dest=${encodeURIComponent(state.destId)}`);
      if (res.ok) state.homeBusCache = await res.json();
    } catch (_) {}
  } else if ((stCode === 'X110' || stCode === 'X108') && !state.returnTripCache) {
    renderTrainBusPlanner(true);
    await fetchReturnTrip();
  }
  renderTrainBusPlanner(false);
}

function renderTrainBusPlanner(isLoading = false) {
  const box = document.getElementById('gtxTrainPlanner');
  if (!box) return;

  // Update visual selection state on chips & full-timetable minute buttons
  document.querySelectorAll('#gtxBody .gtx-chip[data-time]').forEach((el) => {
    el.classList.toggle('is-selected', el.dataset.time === state.selectedTrainTime);
  });
  document.querySelectorAll('#gtxBody .gtx-tt-min[data-time]').forEach((el) => {
    el.classList.toggle('is-selected', el.dataset.time === state.selectedTrainTime);
  });

  if (!state.selectedTrainTime || !state.gtxDataCache) {
    box.innerHTML = '';
    box.classList.add('hidden');
    return;
  }

  box.classList.remove('hidden');
  const tt = state.gtxDataCache.timetable || {};
  const stCode = (tt.station && tt.station.code) || 'X111';
  const stName = (tt.station && tt.station.name) || '동탄역';
  const trainTime = state.selectedTrainTime;
  const { nowMin, trainMin, diffMin, isNextDay } = getTrainDiffFromNow(trainTime);

  if (isLoading) {
    box.innerHTML = `
      <div class="train-plan-box">
        <div class="train-plan-head">
          <span class="train-plan-title">${stName} ${trainTime} 열차 맞춤 버스 계산 중...</span>
          <button type="button" class="train-plan-close" id="btnCloseTrainPlan">닫기</button>
        </div>
        <div style="font-size:12px; color:#64748b;">실시간 정류장 버스 도착시간을 확인하고 있습니다...</div>
      </div>`;
    const closeBtn = document.getElementById('btnCloseTrainPlan');
    if (closeBtn) closeBtn.addEventListener('click', () => { state.selectedTrainTime = null; renderTrainBusPlanner(); });
    return;
  }

  const diffLabel = isNextDay
    ? (diffMin >= 60 ? `약 ${Math.floor(diffMin / 60)}시간 ${diffMin % 60}분 후` : `${diffMin}분 후`)
    : (diffMin === 0 ? '곧 출발' : (diffMin >= 60 ? `${Math.floor(diffMin / 60)}시간 ${diffMin % 60}분 후` : `${diffMin}분 후`));

  // Branch A: 동탄역 출발 (집 → 동탄역 GTX-A)
  if (stCode === 'X111') {
    const PLATFORM_MIN = 5; // 동탄역 정류장 하차 → 지하 6층 GTX 승강장 (실측 반영)
    const allBuses = (state.homeBusCache && Array.isArray(state.homeBusCache.buses)) ? state.homeBusCache.buses : [];
    const gtxBuses = allBuses.filter((b) => (b.tags || []).includes('gtx'));
    const liveRides = gtxBuses.map((b) => b.ride_min || HOME_BUS_RIDE_MIN[b.route] || 11);
    const typRide = liveRides.length ? Math.round(liveRides.reduce((a, b) => a + b, 0) / liveRides.length) : 11;
    const minRide = liveRides.length ? Math.min(...liveRides) : 9;
    const recOffset = typRide + PLATFORM_MIN + 6;
    const deadOffset = minRide + PLATFORM_MIN + 2;
    const recLeaveClock = formatClockMin(trainMin - recOffset);
    const deadlineBoardClock = formatClockMin(trainMin - deadOffset);
    const tSum = (state.homeBusCache && state.homeBusCache.traffic_summary) || {};
    const liveTrafficBadge = tSum.source === 'kakao_live'
      ? `카카오 실시간 도로(${tSum.congestion_label} · 차 ${tSum.road_min}분) + 버스 정차 반영 → 약 ${tSum.bus_min_min}~${tSum.bus_min_max}분`
      : '신호·정류장 정차 포함 예상 소요시간 기준';

    const candidates = [];
    gtxBuses.forEach((b) => {
      const walkMin = b.stop_walk_min || 3;
      const rideMin = b.ride_min || HOME_BUS_RIDE_MIN[b.route] || 17;
      const pushCand = (waitMin, isSecond, rawText) => {
        if (waitMin == null || waitMin < 0) return;
        const canReachStop = waitMin >= Math.max(0.5, walkMin - 1);
        const arriveIn = waitMin + rideMin + PLATFORM_MIN;
        const marginMin = Math.round(diffMin - arriveIn);
        const leaveIn = Math.max(0, Math.round(waitMin - walkMin));
        let status = 'miss';
        let badge = '시간 부족';
        let rank = 100 + Math.abs(marginMin);

        if (!canReachStop) {
          return; // 정류장까지 걸어가면 이미 놓치는 차는 제외
        }
        if (marginMin >= 3 && marginMin <= 15) {
          status = 'best';
          badge = '딱 맞음';
          rank = Math.abs(marginMin - 7);
        } else if (marginMin > 15 && marginMin <= 45) {
          status = 'early';
          badge = '여유 도착';
          rank = 20 + (marginMin - 15);
        } else if (marginMin >= 0 && marginMin < 3) {
          status = 'tight';
          badge = '빠듯함';
          rank = 45 + (3 - marginMin);
        } else if (marginMin > 45) {
          return; // 열차까지 45분 넘게 남는 너무 이른 차는 제외
        }

        candidates.push({
          bus: b,
          isSecond,
          waitMin: Math.round(waitMin),
          rawText,
          walkMin,
          rideMin,
          leaveIn,
          leaveClock: formatClockMin(nowMin + leaveIn),
          arriveClock: formatClockMin(nowMin + Math.round(arriveIn)),
          marginMin,
          status,
          badge,
          rank,
        });
      };

      if (b.has_arrival && typeof b.arrival_sec === 'number' && b.arrival_sec < 90000) {
        pushCand(b.arrival_sec / 60, false, b.arrival_text);
      }
      if (b.next_arrival_text) {
        const nextM = parseEtaTextToMin(b.next_arrival_text);
        if (nextM != null) pushCand(nextM, true, b.next_arrival_text);
      }
    });

    candidates.sort((a, b) => a.rank - b.rank);
    const viable = candidates.filter((c) => c.status !== 'miss');

    let bodyHtml = '';
    if (diffMin > 65) {
      // Far future train (e.g. picked from 전체 시간표) -> Show exact stop-by-stop schedule guide
      const liveMap = {};
      gtxBuses.forEach((b) => { liveMap[b.route] = b.ride_min || HOME_BUS_RIDE_MIN[b.route] || 17; });
      const refRoutes = [
        { no: '208', stop: '신일유토빌(옆)', walk: 3, ride: liveMap['208'] || 12, lat: 37.208980, lng: 127.075250, note: '동탄역(서측) 2정거장 · 최단' },
        { no: '7-1A', stop: '잎새지하차도', walk: 2, ride: liveMap['7-1A'] || 15, lat: 37.209439, lng: 127.071481, note: '149동 옆 · 동탄역(서측)' },
        { no: 'H12', stop: '예당마을(중)', walk: 2, ride: liveMap['H12'] || 16, lat: 37.211022, lng: 127.072149, note: '중앙차로 · 동탄역(동측)' },
        { no: '200 · 709-1 · 205 · 9', stop: '신일유토빌정문', walk: 3, ride: liveMap['200'] || 17, lat: 37.208741, lng: 127.074931, note: '배차 가장 많음 · 동탄역(서측)' },
      ];
      bodyHtml = `
        <div style="font-size:11.5px; color:#475569; margin-bottom:7px; line-height:1.45;">
          열차 출발까지 아직 시간이 많이 남았습니다. 아래 정류장별 목표 탑승 시각에 맞춰 나가시면 됩니다 (승강장 이동 6분 포함).
        </div>
        <div class="train-plan-list">
          ${refRoutes.map((r) => {
            const boardBy = formatClockMin(trainMin - r.ride - PLATFORM_MIN - 2);
            const leaveBy = formatClockMin(trainMin - r.ride - PLATFORM_MIN - r.walk - 3);
            return `
              <div class="train-plan-row" data-slat="${r.lat}" data-slng="${r.lng}" data-sname="${r.stop}">
                <div style="min-width:0; flex:1;">
                  <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
                    <span class="bus-no is-purple" style="min-width:46px; font-size:11.5px; padding:2px 7px;">${r.no}</span>
                    <span style="font-size:11.5px; font-weight:800; color:#0f172a;">${r.stop}</span>
                  </div>
                  <div style="font-size:10.5px; color:#475569; margin-top:3px;">${r.note} · 버스 약 ${r.ride}분</div>
                </div>
                <div style="text-align:right; flex-shrink:0;">
                  <div style="font-size:12px; font-weight:900; color:#6b21a8;">집 출발 ${leaveBy}</div>
                  <div style="font-size:10px; color:#64748b;">${boardBy} 전 탑승</div>
                </div>
              </div>`;
          }).join('')}
        </div>`;
    } else if (viable.length > 0) {
      const shown = viable.slice(0, 5);
      bodyHtml = `
        <div class="train-plan-list">
          ${shown.map((c) => {
            const b = c.bus;
            const rowCls = c.status === 'best' ? 'is-best' : (c.status === 'tight' ? 'is-tight' : '');
            const leaveTxt = c.leaveIn <= 1
              ? '지금 바로 집에서 출발'
              : `${c.leaveIn}분 뒤 집 출발 (${c.leaveClock})`;
            return `
              <div class="train-plan-row ${rowCls}" data-route="${b.route.replace(' (출근)', '')}" data-sid="${b.stop_id || ''}" data-slat="${b.stop_lat || ''}" data-slng="${b.stop_lng || ''}" data-sname="${b.stop_short || ''}">
                <div style="display:flex; align-items:center; gap:8px; min-width:0; flex:1;">
                  <span class="bus-no is-purple" style="min-width:52px; font-size:12px; padding:3px 7px;">${b.route.replace(' (출근)', '')}</span>
                  <div style="min-width:0; flex:1;">
                    <div style="font-size:12px; font-weight:900; color:#0f172a;">${leaveTxt}</div>
                    <div style="font-size:10.5px; color:#334155; margin-top:1px;">
                      ${b.stop_short}(도보 ${c.walkMin}분) · ${c.isSecond ? '다음차 ' : ''}${c.waitMin}분 후 도착
                    </div>
                    <div style="font-size:10px; color:#64748b;">버스 ${c.rideMin}분 + 승강장 ${PLATFORM_MIN}분 → ${c.arriveClock} 도착</div>
                  </div>
                </div>
                <div style="text-align:right; flex-shrink:0;">
                  <span class="plan-badge ${c.status}">${c.badge}</span>
                  <div style="font-size:11px; font-weight:900; color:#0f172a; margin-top:3px;">열차 ${c.marginMin}분 여유</div>
                </div>
              </div>`;
          }).join('')}
        </div>`;
    } else {
      // Either train is too soon (<15m) or no live buses can make it
      const nextOk = findNextCatchableTrain(tt, recOffset);
      const anyLive = gtxBuses.some((b) => b.has_arrival);
      const reason = diffMin < (minRide + PLATFORM_MIN + 2)
        ? `이 열차(${trainTime})는 출발까지 ${diffMin}분 남아, 현재 도로 기준 버스(약 ${minRide}~${Math.max(...liveRides, 17)}분)+승강장 이동(6분)으로 탑승이 어렵습니다.`
        : (anyLive
            ? `현재 도착 예정인 집 앞 버스로는 ${trainTime} 열차 탑승이 어렵습니다.`
            : `현재 실시간 운행 중인 집 앞 동탄역 버스가 없습니다 (심야/배차 대기 중).`);
      const nextBtn = nextOk && nextOk.time !== trainTime
        ? `<button type="button" class="plan-jump-btn" data-jump-time="${nextOk.time}">다음 탑승 가능 열차 ${nextOk.time} (${nextOk.in_min}분 후)로 계산하기 →</button>`
        : '';
      bodyHtml = `
        <div style="font-size:12px; color:#991b1b; background:#fef2f2; border:1px solid #fecaca; border-radius:9px; padding:8px 10px; line-height:1.45;">
          ${reason}
        </div>
        ${nextBtn}`;
    }

    box.innerHTML = `
      <div class="train-plan-box">
        <div class="train-plan-head">
          <span class="train-plan-title">동탄역 ${trainTime} 열차 (${diffLabel}) 맞춤 버스</span>
          <button type="button" class="train-plan-close" id="btnCloseTrainPlan">닫기</button>
        </div>
        <div style="font-size:10.5px; font-weight:700; color:#6b21a8; margin-bottom:6px;">${liveTrafficBadge}</div>
        <div class="train-plan-summary">
          <div class="train-plan-stat">
            <div class="train-plan-stat-lbl">집 출발 권장 시각</div>
            <div class="train-plan-stat-val">${recLeaveClock} <span style="font-size:10.5px; font-weight:700; color:#64748b;">(약 ${recOffset}분 전)</span></div>
          </div>
          <div class="train-plan-stat">
            <div class="train-plan-stat-lbl">정류장 탑승 마지노선</div>
            <div class="train-plan-stat-val">${deadlineBoardClock} <span style="font-size:10.5px; font-weight:700; color:#64748b;">(실시간+승강장 ${PLATFORM_MIN}분)</span></div>
          </div>
        </div>
        ${bodyHtml}
      </div>`;
  } else if (stCode === 'X110') {
    // 구성역 → 동탄역 하행 (단국대 출발)
    const dtArrive = formatClockMin(trainMin + 7);
    const schoolLeave = formatClockMin(trainMin - 28);
    const dkuBuses = (state.returnTripCache && Array.isArray(state.returnTripCache.dku_buses)) ? state.returnTripCache.dku_buses : [];
    const matched = [];
    dkuBuses.forEach((b) => {
      if (b.route === '720-3') return; // 직행버스 제외 (구성역 GTX 연계만)
      const rideAndTransfer = b.route === '502' ? 23 : 22; // 502: 18+5 / 24·59: 8+9+5
      if (b.has_arrival && typeof b.arrival_sec === 'number') {
        const waitMin = Math.round(b.arrival_sec / 60);
        const margin = Math.round(diffMin - (waitMin + rideAndTransfer));
        if (margin >= -2 && margin <= 35) {
          matched.push({ b, waitMin, margin, rideAndTransfer });
        }
      }
    });
    const listHtml = matched.length
      ? `<div class="train-plan-list">${matched.map((m) => {
          const st = m.margin >= 3 ? 'best' : (m.margin >= 0 ? 'tight' : 'miss');
          const lbl = m.margin >= 3 ? '탑승 가능' : (m.margin >= 0 ? '빠듯함' : '시간 부족');
          return `
            <div class="train-plan-row ${st === 'best' ? 'is-best' : (st === 'tight' ? 'is-tight' : 'is-miss')}">
              <div style="display:flex; align-items:center; gap:8px; min-width:0; flex:1;">
                <span class="bus-no is-blue" style="min-width:48px; font-size:12px; padding:3px 7px;">${m.b.route}</span>
                <div style="min-width:0;">
                  <div style="font-size:12px; font-weight:800; color:#0f172a;">${m.b.stop_short} · ${m.waitMin}분 후 도착</div>
                  <div style="font-size:10.5px; color:#475569;">구성역 승강장까지 약 ${m.rideAndTransfer}분 소요</div>
                </div>
              </div>
              <div style="text-align:right; flex-shrink:0;">
                <span class="plan-badge ${st}">${lbl}</span>
                <div style="font-size:10.5px; font-weight:800; color:#0f172a; margin-top:2px;">${m.margin >= 0 ? `열차 ${m.margin}분 여유` : `${Math.abs(m.margin)}분 부족`}</div>
              </div>
            </div>`;
        }).join('')}</div>`
      : `<div style="font-size:11.5px; color:#475569; line-height:1.45;">단국대에서 구성역 GTX 승강장까지는 약 25분 소요됩니다. <strong>${schoolLeave}</strong>쯤 교내 502번(또는 죽전역 셔틀·24번)을 타시면 여유 있게 탈 수 있습니다.</div>`;

    box.innerHTML = `
      <div class="train-plan-box">
        <div class="train-plan-head">
          <span class="train-plan-title">구성역 ${trainTime} 열차 (${diffLabel}) 하교 안내</span>
          <button type="button" class="train-plan-close" id="btnCloseTrainPlan">닫기</button>
        </div>
        <div class="train-plan-summary">
          <div class="train-plan-stat">
            <div class="train-plan-stat-lbl">단국대 출발 권장</div>
            <div class="train-plan-stat-val">${schoolLeave} <span style="font-size:10.5px; font-weight:700; color:#64748b;">(약 28분 전)</span></div>
          </div>
          <div class="train-plan-stat">
            <div class="train-plan-stat-lbl">동탄역 예상 도착</div>
            <div class="train-plan-stat-val">${dtArrive} <span style="font-size:10.5px; font-weight:700; color:#64748b;">(+7분)</span></div>
          </div>
        </div>
        ${listHtml}
      </div>`;
  } else {
    // 수서역 → 동탄역 하행 (서울여대 출발)
    const dtArrive = formatClockMin(trainMin + 20);
    const schoolLeave = formatClockMin(trainMin - 55);
    const suseoTarget = formatClockMin(trainMin - 6);
    box.innerHTML = `
      <div class="train-plan-box">
        <div class="train-plan-head">
          <span class="train-plan-title">수서역 ${trainTime} 열차 (${diffLabel}) 하교 안내</span>
          <button type="button" class="train-plan-close" id="btnCloseTrainPlan">닫기</button>
        </div>
        <div class="train-plan-summary">
          <div class="train-plan-stat">
            <div class="train-plan-stat-lbl">서울여대 출발 권장</div>
            <div class="train-plan-stat-val">${schoolLeave} <span style="font-size:10.5px; font-weight:700; color:#64748b;">(약 55분 전)</span></div>
          </div>
          <div class="train-plan-stat">
            <div class="train-plan-stat-lbl">동탄역 예상 도착</div>
            <div class="train-plan-stat-val">${dtArrive} <span style="font-size:10.5px; font-weight:700; color:#64748b;">(+20분)</span></div>
          </div>
        </div>
        <div style="font-size:11.5px; color:#475569; line-height:1.45;">
          수서역 GTX 개찰구에 <strong>${suseoTarget}</strong>까지 도착하도록 서울여대 정문 버스(155·202·2155번 → 7호선 → 강남구청 → 수인분당선 수서역, 약 48분)를 이용해 주세요.
        </div>
      </div>`;
  }

  const closeBtn = document.getElementById('btnCloseTrainPlan');
  if (closeBtn) {
    closeBtn.addEventListener('click', () => {
      state.selectedTrainTime = null;
      renderTrainBusPlanner();
    });
  }
  box.querySelectorAll('.train-plan-row[data-route]').forEach((row) => {
    row.addEventListener('click', () => {
      openBusRouteModal({
        route: row.dataset.route,
        stopId: row.dataset.sid || '',
        stopName: row.dataset.sname || '',
        stopLat: parseFloat(row.dataset.slat) || null,
        stopLng: parseFloat(row.dataset.slng) || null,
      });
    });
  });
  box.querySelectorAll('.plan-jump-btn[data-jump-time]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.selectedTrainTime = null;
      selectGtxTrain(btn.dataset.jumpTime);
    });
  });
}

async function fetchGtxGuide() {
  const titleEl = document.getElementById('gtxTitle');
  const badgeEl = document.getElementById('gtxBadge');
  const bodyEl = document.getElementById('gtxBody');
  if (!bodyEl) return;

  const qs = new URLSearchParams({ dest: state.destId });
  if (state.myLat != null && state.myLng != null) {
    qs.set('lat', state.myLat.toFixed(6));
    qs.set('lng', state.myLng.toFixed(6));
  }
  if (state.gtxDayType) qs.set('day_type', state.gtxDayType);
  if (state.destId === 'dongtan_home' && state.returnOrigin && state.returnOrigin !== 'auto') {
    qs.set('return_origin', state.returnOrigin);
  }

  try {
    const res = await fetch(`${API_BASE}/api/homego/gtx-guide?${qs.toString()}`);
    if (!res.ok) throw new Error('gtx error');
    const data = await res.json();
    state.gtxDataCache = data;
    const g = data.guide || {};
    const tt = data.timetable || {};

    if (titleEl) titleEl.textContent = g.title || 'GTX-A 경로 · 시간표';
    if (badgeEl) badgeEl.textContent = g.badge || 'GTX-A';

    const upcoming = Array.isArray(tt.upcoming) ? tt.upcoming : [];
    const chipsHtml = upcoming.length
      ? upcoming.map((u, idx) => `
          <button type="button" class="gtx-chip ${idx === 0 ? 'is-first' : ''} ${state.selectedTrainTime === u.time ? 'is-selected' : ''}" data-time="${u.time}" data-inmin="${u.in_min}">
            <div class="gtx-chip-t">${u.time}</div>
            <div class="gtx-chip-in">${u.in_min === 0 ? '곧 출발' : `${u.in_min}분 후`}</div>
          </button>
        `).join('')
      : `<div style="font-size:12px; color:#6b21a8;">금일 막차(${tt.last_train || '-'}) 운행이 종료되었습니다. 첫차 ${tt.first_train || '05:30'}</div>`;

    const stepsHtml = (g.steps || []).map((s) => `
      <div class="gtx-step">
        <span class="gtx-step-tag ${s.tag === 'GTX-A' ? 'is-gtx' : ''}">${s.tag}</span>
        <div style="min-width:0; flex:1;">
          <div style="font-weight:800; color:#0f172a;">${s.title}</div>
          <div style="font-size:11px; color:#475569;">${s.detail}</div>
        </div>
      </div>
    `).join('');

    const quickLinks = Array.isArray(g.quick_links) ? g.quick_links : [];
    const linksHtml = quickLinks.map((l, idx) => {
      if (l.provider === 'kakao' || l.provider === 'naver') {
        return `<button type="button" class="gtx-link" style="cursor:pointer; font-family:inherit;" data-qlink-idx="${idx}">${l.label} →</button>`;
      }
      return `<a class="gtx-link" href="${l.url}" target="_blank" rel="noopener">${l.label} →</a>`;
    }).join('');

    const hourlyHtml = (tt.hourly || []).map((h) => `
      <div class="gtx-tt-row">
        <span class="gtx-tt-h">${h.hour}시</span>
        <span class="gtx-tt-m">${(h.minutes || []).map((m) => {
          const fullT = `${h.hour}:${m}`;
          return `<button type="button" class="gtx-tt-min ${state.selectedTrainTime === fullT ? 'is-selected' : ''}" data-time="${fullT}">${m}</button>`;
        }).join(' ')}</span>
      </div>
    `).join('');

    const curDay = tt.day_type || '1';
    bodyEl.innerHTML = `
      <div class="gtx-next-box">
        <div class="gtx-next-head">
          <span>${(tt.station && tt.station.name) || '동탄역'} 출발 · ${tt.direction_label || ''}</span>
          <div style="display:flex; gap:4px; align-items:center;">
            <button type="button" class="gtx-day-btn ${curDay === '1' ? 'active' : ''}" data-day="1">평일</button>
            <button type="button" class="gtx-day-btn ${curDay === '3' ? 'active' : ''}" data-day="3">휴일</button>
          </div>
        </div>
        <div class="gtx-tap-hint">
          <span>열차 시각을 누르면 타야 할 버스를 자동 계산합니다</span>
        </div>
        <div class="gtx-chips">${chipsHtml}</div>
        <div id="gtxTrainPlanner" class="hidden"></div>
        <div style="display:flex; justify-content:space-between; align-items:center; margin-top:6px; font-size:10.5px; color:#6b21a8;">
          <span>첫차 ${tt.first_train || '-'} · 막차 ${tt.last_train || '-'} (공식 gtx-a.com)</span>
          <button type="button" id="btnToggleGtxFull" class="gtx-day-btn">${state.gtxShowFull ? '시간표 접기' : '전체 시간표'}</button>
        </div>
        <div id="gtxFullTable" class="gtx-full-tt ${state.gtxShowFull ? '' : 'hidden'}">${hourlyHtml}</div>
      </div>
      <div class="gtx-steps">${stepsHtml}</div>
      <div id="gtxGuseongInline"></div>
      <div style="font-size:11px; color:#64748b; display:flex; justify-content:space-between; gap:6px; flex-wrap:wrap; margin-top:8px;">
        <span>예상 소요: <strong style="color:#0f172a;">${g.est_total || ''}</strong></span>
        <span>${g.fare_note || ''}</span>
      </div>
      <div class="gtx-links">${linksHtml}</div>
    `;
    if (state.destId === 'dongtan_home') renderReturnTripUI();
    else renderGuseongTransferUI();

    bodyEl.querySelectorAll('.gtx-chip[data-time]').forEach((btn) => {
      btn.addEventListener('click', () => selectGtxTrain(btn.dataset.time));
    });
    bodyEl.querySelectorAll('.gtx-tt-min[data-time]').forEach((btn) => {
      btn.addEventListener('click', () => selectGtxTrain(btn.dataset.time));
    });
    if (state.selectedTrainTime) {
      renderTrainBusPlanner();
    }

    bodyEl.querySelectorAll('[data-qlink-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const l = quickLinks[Number(btn.dataset.qlinkIdx)];
        if (!l) return;
        openQuickMapAppLink(l);
      });
    });
    bodyEl.querySelectorAll('.gtx-day-btn[data-day]').forEach((b) => {
      b.addEventListener('click', () => {
        state.gtxDayType = b.dataset.day;
        state.selectedTrainTime = null;
        fetchGtxGuide();
      });
    });
    const toggleBtn = document.getElementById('btnToggleGtxFull');
    if (toggleBtn) {
      toggleBtn.addEventListener('click', () => {
        state.gtxShowFull = !state.gtxShowFull;
        const tbl = document.getElementById('gtxFullTable');
        if (tbl) tbl.classList.toggle('hidden', !state.gtxShowFull);
        toggleBtn.textContent = state.gtxShowFull ? '시간표 접기' : '전체 시간표';
      });
    }
  } catch (e) {
    bodyEl.innerHTML = `<div style="font-size:12px; color:#64748b;">GTX-A 시간표를 불러오지 못했습니다. <a href="https://www.gtx-a.com/trainT.do" target="_blank" rel="noopener" style="color:#7e22ce;font-weight:700;">공식 시간표 열기 →</a></div>`;
  }
}

function renderNearbyAndRoutes() {
  const listEl = document.getElementById('nearbyList');
  if (!state.nearby.length) {
    listEl.innerHTML = `<div style="font-size:12.5px; color:#64748b; padding:6px 2px;">주변 정류장 정보가 없습니다. 위 대중교통 길찾기 버튼을 바로 눌러주세요!</div>`;
  } else {
    listEl.innerHTML = state.nearby.map((st, idx) => `
      <div class="stop-item" data-idx="${idx}">
        <div style="display:flex; align-items:center; gap:8px; min-width:0;">
          <span class="stop-pill ${st.kind === 'subway' ? 'pill-subway' : 'pill-bus'}">${st.kind === 'subway' ? '지하철' : '버스'}</span>
          <div style="min-width:0;">
            <div class="stop-name">${st.name}</div>
            <div class="stop-sub">${st.sub || ''}</div>
          </div>
        </div>
        <div class="stop-walk">도보 ${st.walk_min}분<br/><span style="font-size:10.5px;color:#64748b;font-weight:600;">${st.distance_m}m</span></div>
      </div>
    `).join('');
    listEl.querySelectorAll('.stop-item').forEach((el) => {
      el.addEventListener('click', () => {
        const st = state.nearby[Number(el.dataset.idx)];
        if (st && st.lat && st.lng) focusStopOnMap({ lat: st.lat, lng: st.lng, name: st.name });
      });
    });
  }

  const rc = document.getElementById('inAppRoutesCard');
  const rl = document.getElementById('inAppRoutesList');
  if (state.routes && state.routes.length) {
    rc.classList.remove('hidden');
    document.getElementById('routeCountBadge').textContent = `${state.routes.length}개 경로`;
    rl.innerHTML = state.routes.map((r, i) => {
      const summary = r.legs.map((l) => l.mode === 'walk' ? l.label : `${l.mode === 'subway' ? '🚇' : '🚌'}${l.label}`).join(' → ');
      return `
        <div class="stop-item" style="flex-direction:column; align-items:flex-start; gap:4px;">
          <div style="display:flex; justify-content:space-between; width:100%; font-weight:800; font-size:14px;">
            <span>경로 ${i + 1} · 약 ${r.total_min}분</span>
            <span style="color:#2563eb; font-size:12.5px;">환승 ${r.transfers}회 · ${r.payment ? r.payment.toLocaleString() + '원' : ''}</span>
          </div>
          <div style="font-size:12px; color:#475569; line-height:1.45;">${summary}</div>
        </div>
      `;
    }).join('');
  } else {
    rc.classList.add('hidden');
  }
}

async function fetchLocationContext(lat, lng) {
  try {
    const res = await fetch(`${API_BASE}/api/homego/context?lat=${lat.toFixed(6)}&lng=${lng.toFixed(6)}&dest=${encodeURIComponent(state.destId)}`);
    if (!res.ok) throw new Error('context error');
    const data = await res.json();
    state.myAddress = data.address || `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
    state.nearby = Array.isArray(data.nearby) ? data.nearby : [];
    state.routes = Array.isArray(data.routes) ? data.routes : [];

    document.getElementById('curAddress').textContent = state.myAddress;
    const dest = getDest();
    const km = haversineKm(lat, lng, dest.lat, dest.lng);
    document.getElementById('distBadge').textContent =
      km < 1 ? `${Math.round(km * 1000)}m` : `약 ${km.toFixed(1)}km`;

    renderNearbyAndRoutes();
    renderMap();
    fetchGtxGuide();
    if (state.destId === 'dongtan_home') fetchReturnTrip();
    else fetchGuseongTransfer();
  } catch (e) {
    document.getElementById('curAddress').textContent = `위도 ${lat.toFixed(4)}, 경도 ${lng.toFixed(4)}`;
    renderMap();
  }
}

function requestGps() {
  if (!navigator.geolocation) {
    document.getElementById('curAddress').textContent = '이 브라우저는 GPS를 지원하지 않습니다.';
    return;
  }
  document.getElementById('curAddress').textContent = '현재 GPS 위치 확인 중...';
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      state.myLat = pos.coords.latitude;
      state.myLng = pos.coords.longitude;
      fetchLocationContext(state.myLat, state.myLng);
    },
    () => {
      document.getElementById('curAddress').textContent = '위치 권한을 허용해 주세요 (주소창 자물쇠 → 위치 허용)';
      showToast('브라우저 위치 권한을 허용해 주세요!');
    },
    { enableHighAccuracy: true, timeout: 10000, maximumAge: 15000 }
  );
}

function openAppWithFallback(appUrl, webUrl) {
  const start = Date.now();
  const isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
  if (!isMobile || !appUrl) {
    window.open(webUrl, '_blank', 'noopener');
    return;
  }
  window.location.href = appUrl;
  setTimeout(() => {
    if (!document.hidden && Date.now() - start < 2200) {
      window.open(webUrl, '_blank', 'noopener');
    }
  }, 1300);
}

function openQuickMapAppLink(l) {
  const slat = l.slat != null ? l.slat : state.myLat;
  const slng = l.slng != null ? l.slng : state.myLng;
  const sname = encodeURIComponent(l.sname || '현재위치');
  const dlat = l.dlat;
  const dlng = l.dlng;
  const dname = encodeURIComponent(l.dname || '');
  if (l.provider === 'kakao' && dlat && dlng) {
    const appUrl = (slat != null && slng != null)
      ? `kakaomap://route?sp=${Number(slat).toFixed(6)},${Number(slng).toFixed(6)}&ep=${Number(dlat).toFixed(6)},${Number(dlng).toFixed(6)}&by=PUBLICTRANSIT`
      : `kakaomap://look?p=${Number(dlat).toFixed(6)},${Number(dlng).toFixed(6)}`;
    const webUrl = l.url || `https://map.kakao.com/link/to/${dname},${dlat},${dlng}`;
    openAppWithFallback(appUrl, webUrl);
    return;
  }
  if (l.provider === 'naver' && dlat && dlng) {
    const appUrl = (slat != null && slng != null)
      ? `nmap://route/public?slat=${Number(slat).toFixed(6)}&slng=${Number(slng).toFixed(6)}&sname=${sname}&dlat=${Number(dlat).toFixed(6)}&dlng=${Number(dlng).toFixed(6)}&dname=${dname}&appname=homego`
      : `nmap://place?lat=${Number(dlat).toFixed(6)}&lng=${Number(dlng).toFixed(6)}&name=${dname}&appname=homego`;
    const webUrl = l.url || `https://map.naver.com/p/search/${dname}`;
    openAppWithFallback(appUrl, webUrl);
    return;
  }
  if (l.url) window.open(l.url, '_blank', 'noopener');
}

function openKakaoTransit() {
  const dest = getDest();
  const sp = state.myLat != null ? `${state.myLat.toFixed(6)},${state.myLng.toFixed(6)}` : '';
  const ep = `${dest.lat},${dest.lng}`;
  const appUrl = sp
    ? `kakaomap://route?sp=${sp}&ep=${ep}&by=PUBLICTRANSIT`
    : `kakaomap://look?p=${ep}`;
  const webUrl = `https://map.kakao.com/link/to/${encodeURIComponent(dest.name)},${dest.lat},${dest.lng}`;
  openAppWithFallback(appUrl, webUrl);
}

function openNaverTransit() {
  const dest = getDest();
  const dname = encodeURIComponent(dest.name);
  const appUrl = state.myLat != null
    ? `nmap://route/public?slat=${state.myLat.toFixed(6)}&slng=${state.myLng.toFixed(6)}&sname=${encodeURIComponent('현재위치')}&dlat=${dest.lat}&dlng=${dest.lng}&dname=${dname}&appname=homego`
    : `nmap://place?lat=${dest.lat}&lng=${dest.lng}&name=${dname}&appname=homego`;
  const webUrl = state.myLat != null
    ? `https://map.naver.com/p/directions/${state.myLng.toFixed(6)},${state.myLat.toFixed(6)},${encodeURIComponent('현재위치')},,/${dest.lng},${dest.lat},${dname},,/-/transit`
    : `https://map.naver.com/p/search/${dname}`;
  openAppWithFallback(appUrl, webUrl);
}

function openGoogleTransit() {
  const dest = getDest();
  // Omit origin so Google Maps uses live '내 위치' instead of a Plus Code; pass readable Korean landmark/address as destination
  const destQuery = dest.id === 'dongtan_home'
    ? (dest.address || '예당마을 롯데캐슬')
    : (dest.name || dest.address);
  const url = `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(destQuery)}&travelmode=transit`;
  window.open(url, '_blank', 'noopener');
}

async function pingDad() {
  if (state.myLat == null || state.myLng == null) {
    showToast('먼저 GPS 위치를 확인하고 있어요!');
    requestGps();
    return;
  }
  const btn = document.getElementById('btnPingDad');
  const orig = btn.textContent;
  btn.disabled = true;
  btn.textContent = '아빠에게 위치 전송 중...';
  try {
    const res = await fetch(`${API_BASE}/api/homego/ping-dad`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-HomeGo-App': 'family-v1',
      },
      body: JSON.stringify({
        lat: state.myLat,
        lng: state.myLng,
        who: state.who,
        address: state.myAddress,
        dest_id: state.destId,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.ok) {
      showToast('✅ 아빠 텔레그램으로 내 위치를 보냈어요!', 3000);
    } else {
      showToast(data.detail || '전송에 실패했습니다.');
    }
  } catch (e) {
    showToast('네트워크 오류로 전송하지 못했습니다.');
  } finally {
    btn.disabled = false;
    btn.textContent = orig;
  }
}

async function boot() {
  if ('serviceWorker' in navigator) {
    let swReloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (swReloading) return;
      swReloading = true;
      window.location.reload();
    });
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  document.querySelectorAll('.dest-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.destId = btn.dataset.dest;
      updateDestUI();
      if (state.myLat != null) fetchLocationContext(state.myLat, state.myLng);
    });
  });

  document.querySelectorAll('.who-chip').forEach((chip) => {
    chip.classList.toggle('active', chip.dataset.who === state.who);
    chip.addEventListener('click', () => {
      state.who = chip.dataset.who;
      localStorage.setItem('homego_who', state.who);
      document.querySelectorAll('.who-chip').forEach((c) => c.classList.toggle('active', c.dataset.who === state.who));
    });
  });

  document.getElementById('btnKakaoTransit').addEventListener('click', openKakaoTransit);
  document.getElementById('btnNaverTransit').addEventListener('click', openNaverTransit);
  document.getElementById('btnGoogleTransit').addEventListener('click', openGoogleTransit);
  document.getElementById('btnPingDad').addEventListener('click', pingDad);
  document.getElementById('btnRefreshGps').addEventListener('click', requestGps);
  document.getElementById('btnRefreshHomeBus').addEventListener('click', () => fetchHomeBuses(true));
  document.getElementById('btnRefreshReturnBus').addEventListener('click', () => fetchReturnTrip(true));
  document.querySelectorAll('#returnOriginTabs .bus-pill-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.returnOrigin = btn.dataset.rorigin || 'dku';
      renderReturnTripUI();
      fetchGtxGuide();
    });
  });
  const toggleMapBtn = document.getElementById('btnToggleMap');
  if (toggleMapBtn) {
    toggleMapBtn.addEventListener('click', () => {
      state.mapCollapsed = !state.mapCollapsed;
      localStorage.setItem('homego_map_collapsed', state.mapCollapsed ? '1' : '0');
      applyMapCollapsedUI();
    });
  }
  applyMapCollapsedUI();

  const globalRefreshBtn = document.getElementById('btnGlobalRefresh');
  if (globalRefreshBtn) {
    globalRefreshBtn.addEventListener('click', async () => {
      globalRefreshBtn.classList.add('is-spinning');
      globalRefreshBtn.disabled = true;
      try {
        if ('serviceWorker' in navigator) {
          const reg = await navigator.serviceWorker.getRegistration();
          if (reg) reg.update().catch(() => {});
        }
        requestGps();
        await Promise.all([
          state.destId === 'dongtan_home' ? fetchReturnTrip(true) : fetchHomeBuses(true),
          fetchGtxGuide(),
          state.destId === 'dku_jukjeon' ? fetchGuseongTransfer(true) : Promise.resolve(),
        ]);
        showToast('실시간 버스·GTX·환승 정보를 새로고침했습니다');
      } finally {
        setTimeout(() => {
          globalRefreshBtn.classList.remove('is-spinning');
          globalRefreshBtn.disabled = false;
        }, 400);
      }
    });
  }

  // Live proximity watcher: when riding GTX-A toward 구성역/죽전역, auto-refresh transfer buses every 30s
  if (navigator.geolocation) {
    let lastWatchTs = 0;
    navigator.geolocation.watchPosition(
      (pos) => {
        state.myLat = pos.coords.latitude;
        state.myLng = pos.coords.longitude;
        const nowTs = Date.now();
        if (nowTs - lastWatchTs > 28000) {
          lastWatchTs = nowTs;
          if (state.destId === 'dku_jukjeon') fetchGuseongTransfer(true);
          else if (state.destId === 'dongtan_home') fetchReturnTrip(true);
        }
      },
      () => {},
      { enableHighAccuracy: false, maximumAge: 20000, timeout: 15000 }
    );
  }
  document.querySelectorAll('#homeBusFilterTabs .bus-pill-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.homeBusFilter = btn.dataset.bfilter || 'smart';
      renderHomeBusList();
    });
  });
  document.getElementById('btnRecenter').addEventListener('click', () => {
    state.focusStop = null;
    if (state.myLat != null) { renderMap(); panToCoord(state.myLat, state.myLng); }
    else requestGps();
  });
  document.getElementById('btnFitBoth').addEventListener('click', () => {
    state.focusStop = null;
    renderMap();
  });
  const routeModal = document.getElementById('busRouteModal');
  const btnCloseRoute = document.getElementById('btnCloseRouteModal');
  const btnRefreshRoute = document.getElementById('btnRouteRefresh');
  const btnRouteMap = document.getElementById('btnRouteShowMap');
  if (btnCloseRoute) btnCloseRoute.addEventListener('click', closeBusRouteModal);
  if (routeModal) {
    routeModal.addEventListener('click', (e) => {
      if (e.target === routeModal) closeBusRouteModal();
    });
  }
  if (btnRefreshRoute) {
    btnRefreshRoute.addEventListener('click', () => {
      if (routeModalState.route) openBusRouteModal(routeModalState);
    });
  }
  document.querySelectorAll('#busRouteModal .route-view-tab[data-rview]').forEach((btn) => {
    btn.addEventListener('click', () => {
      routeModalState.view = btn.dataset.rview || 'list';
      applyRouteViewTabUI();
    });
  });
  const btnRouteMapFocus = document.getElementById('btnRouteMapFocus');
  const btnRouteMapFitAll = document.getElementById('btnRouteMapFitAll');
  if (btnRouteMapFocus) btnRouteMapFocus.addEventListener('click', () => renderBusRouteMap(false));
  if (btnRouteMapFitAll) btnRouteMapFitAll.addEventListener('click', () => renderBusRouteMap(true));
  if (btnRouteMap) {
    btnRouteMap.addEventListener('click', () => {
      const { stopLat, stopLng, stopName, route } = routeModalState;
      closeBusRouteModal();
      if (stopLat && stopLng) {
        focusStopOnMap({ lat: stopLat, lng: stopLng, name: stopName, route });
      }
    });
  }
  document.getElementById('btnCopyAddr').addEventListener('click', async () => {
    const dest = getDest();
    try {
      await navigator.clipboard.writeText(dest.address);
      showToast('주소를 복사했습니다');
    } catch {
      showToast(dest.address);
    }
  });

  try {
    const res = await fetch(`${API_BASE}/api/homego/config`);
    if (res.ok) {
      const cfg = await res.json();
      if (cfg.destinations) state.dests = cfg.destinations;
      state.kakaoJsKey = cfg.kakao_js_key || '';
    }
  } catch (e) {}

  state.kakaoReady = await loadKakaoSdk(state.kakaoJsKey);
  updateDestUI();
  requestGps();
}

boot();
