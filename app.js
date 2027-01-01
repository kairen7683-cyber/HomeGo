const API_BASE = 'https://hub.chemplantstudio.com';

const DEFAULT_DESTS = {
  dongtan_home: {
    id: 'dongtan_home',
    label: '동탄 집',
    country: 'KR',
    lat: 37.209884,
    lng: 127.072195,
    name: '예당마을 롯데캐슬',
    address: '경기도 화성시 동탄반석로 231 예당마을 롯데캐슬 149동',
    address_short: '경기도 화성시 동탄반석로 231',
    nearby_hint: '예당마을 롯데캐슬 · 서동탄역/동탄역 인근',
  },
  tokyo_stay: {
    id: 'tokyo_stay',
    label: '도쿄 숙소',
    country: 'JP',
    lat: 35.701687,
    lng: 139.720810,
    name: 'エクラン早稲田夏目坂',
    address: '〒162-0056 東京都新宿区若松町36-25 エクラン早稲田夏目坂',
    address_ko: '에크란 와세다 나츠메자카 (도쿄 신주쿠구 와카마츠초 36-25)',
    address_short: '東京都新宿区若松町36-25',
    nearby_hint: '오에도선 와카마츠카와다역 도보 5분 · 토자이선 와세다역 도보 7분',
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
  autoSwitchedCountry: false,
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
  const dest = getDest();
  const shouldUseKakao = dest.country === 'KR' && state.kakaoReady;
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
    setEngineLabel(dest.country === 'JP' ? '도쿄 지도 · OpenStreetMap' : '지도 · OpenStreetMap');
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
    content: `<div class="home-pin">🏠 ${dest.label}</div>`,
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
    const badge = st.kind === 'subway' ? '🚇' : '🚏';
    const ov = new window.kakao.maps.CustomOverlay({
      position: p,
      content: `<div style="background:#fff;border:1.5px solid #2563eb;border-radius:999px;padding:2px 6px;font-size:10.5px;font-weight:800;color:#1e3a8a;box-shadow:0 2px 6px rgba(0,0,0,.15);white-space:nowrap;">${badge} ${st.name.slice(0, 10)}</div>`,
      yAnchor: 1.2,
    });
    ov.setMap(kakaoMap);
    kakaoOverlays.push(ov);
  });

  if (state.myLat != null) {
    const km = haversineKm(state.myLat, state.myLng, dest.lat, dest.lng);
    if (km < 80) {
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
    html: `<div class="home-pin">🏠 ${dest.label}</div>`,
    iconSize: [90, 26],
    iconAnchor: [45, 26],
  });
  const hm = L.marker([dest.lat, dest.lng], { icon: homeIcon }).addTo(leafletMap);
  leafletLayers.push(hm);

  if (state.myLat != null && state.myLng != null) {
    pts.push([state.myLat, state.myLng]);
    const meIcon = L.divIcon({
      className: '',
      html: `<div class="me-dot"></div>`,
      iconSize: [16, 16],
      iconAnchor: [8, 8],
    });
    const mm = L.marker([state.myLat, state.myLng], { icon: meIcon }).addTo(leafletMap);
    leafletLayers.push(mm);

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
    const badge = st.kind === 'subway' ? '🚇' : '🚏';
    const ic = L.divIcon({
      className: '',
      html: `<div style="background:#fff;border:1.5px solid #2563eb;border-radius:999px;padding:2px 6px;font-size:10.5px;font-weight:800;color:#1e3a8a;box-shadow:0 2px 6px rgba(0,0,0,.15);white-space:nowrap;">${badge} ${st.name.slice(0, 10)}</div>`,
    });
    leafletLayers.push(L.marker([st.lat, st.lng], { icon: ic }).addTo(leafletMap));
  });
}

function panToCoord(lat, lng) {
  if (state.useKakao && kakaoMap) {
    kakaoMap.panTo(new window.kakao.maps.LatLng(lat, lng));
    kakaoMap.setLevel(3);
  } else if (leafletMap) {
    leafletMap.setView([lat, lng], 16, { animate: true });
  }
}

function updateDestUI() {
  const dest = getDest();
  document.querySelectorAll('.dest-tab').forEach((b) => {
    b.classList.toggle('active', b.dataset.dest === state.destId);
  });
  document.getElementById('destHint').textContent = `목적지: ${dest.address_ko || dest.address}`;
  document.getElementById('koreaCtas').classList.toggle('hidden', dest.country !== 'KR');
  document.getElementById('tokyoCtas').classList.toggle('hidden', dest.country !== 'JP');
  if (state.myLat != null) {
    const km = haversineKm(state.myLat, state.myLng, dest.lat, dest.lng);
    document.getElementById('distBadge').textContent =
      km < 1 ? `${Math.round(km * 1000)}m` : `약 ${km.toFixed(1)}km`;
  }
  renderMap();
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
        if (st && st.lat && st.lng) panToCoord(st.lat, st.lng);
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

    if (!state.autoSwitchedCountry && data.detected_country === 'JP') {
      state.autoSwitchedCountry = true;
      state.destId = 'tokyo_stay';
      updateDestUI();
    }

    document.getElementById('curAddress').textContent = state.myAddress;
    const dest = getDest();
    const km = haversineKm(lat, lng, dest.lat, dest.lng);
    document.getElementById('distBadge').textContent =
      km < 1 ? `${Math.round(km * 1000)}m` : `약 ${km.toFixed(1)}km`;

    renderNearbyAndRoutes();
    renderMap();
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
  const origin = state.myLat != null ? `&origin=${state.myLat.toFixed(6)},${state.myLng.toFixed(6)}` : '';
  const url = `https://www.google.com/maps/dir/?api=1${origin}&destination=${dest.lat},${dest.lng}&travelmode=transit`;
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
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  // Bind UI events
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
  document.getElementById('btnGoogleTransitKr').addEventListener('click', openGoogleTransit);
  document.getElementById('btnGoogleTransitJp').addEventListener('click', openGoogleTransit);
  document.getElementById('btnShowTaxiCard').addEventListener('click', () => {
    document.getElementById('taxiModal').classList.remove('hidden');
  });
  document.getElementById('btnCloseTaxi').addEventListener('click', () => {
    document.getElementById('taxiModal').classList.add('hidden');
  });
  document.getElementById('btnPingDad').addEventListener('click', pingDad);
  document.getElementById('btnRefreshGps').addEventListener('click', requestGps);
  document.getElementById('btnRecenter').addEventListener('click', () => {
    if (state.myLat != null) panToCoord(state.myLat, state.myLng);
    else requestGps();
  });
  document.getElementById('btnFitBoth').addEventListener('click', renderMap);
  document.getElementById('btnCopyAddr').addEventListener('click', async () => {
    const dest = getDest();
    try {
      await navigator.clipboard.writeText(dest.address);
      showToast('📋 주소를 복사했습니다!');
    } catch {
      showToast(dest.address);
    }
  });

  // Load config & Kakao JS SDK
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
