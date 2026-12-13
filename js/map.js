function canSendPublicChat() {
  return isVip;
}

function rebuildCityRosters() {
  cityRosterMap.clear();
  people.forEach(p => {
    const list = cityRosterMap.get(p.homeCityId) || [];
    list.push(p.id);
    cityRosterMap.set(p.homeCityId, list);
  });
  const selfList = cityRosterMap.get(myHomeCityId) || [];
  if (!selfList.includes('me')) {
    selfList.push('me');
    cityRosterMap.set(myHomeCityId, selfList);
  }
}

function getCityNameById(cityId) {
  return cities.find(c => c.id === cityId)?.name || 'نامشخص';
}

function ensureTehranShowcaseCoords() {
  const cosLat = Math.max(0.2, Math.cos((publicHubSpot.lat * Math.PI) / 180));
  people.forEach((p, idx) => {
    if (!tehranShowcaseCoordsMap.has(p.id)) {
      const bearing = (idx * 2.39996) + (Math.random() - 0.5) * 0.45;
      const safeDistM = 350 + ((idx * 1120 + Math.floor(Math.random() * 1400)) % 9500);
      const dLat = (safeDistM * Math.cos(bearing)) / 111320;
      const dLng = (safeDistM * Math.sin(bearing)) / (111320 * cosLat);
      tehranShowcaseCoordsMap.set(p.id, {
        lat: Number((publicHubSpot.lat + dLat).toFixed(5)),
        lng: Number((publicHubSpot.lng + dLng).toFixed(5))
      });
    }
  });
}

const map = L.map('map', {
  center: [mySpot.lat, mySpot.lng],
  zoom: 15,
  zoomControl: false,
  doubleClickZoom: true,
  boxZoom: true,
  keyboard: true,
  preferCanvas: true
});
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19,
  updateWhenIdle: true,
  keepBuffer: 1
}).addTo(map);

const circleLayer = L.layerGroup().addTo(map);
const markerLayer = L.layerGroup().addTo(map);
const peerMarkers = new Map();
let radiusCircle = null;
let myMarker = null;
let manualSpotBadgeMarker = null;

function notifyVipRequired(featureName = 'این قابلیت') {
  showMapToast(`👑 ${featureName} ویژه حساب ویژه است`);
}

function getPersonEffectiveCoords(person) {
  if (locationMode !== 'city') {
    return { lat: person.lat, lng: person.lng };
  }
  ensureTehranShowcaseCoords();
  return tehranShowcaseCoordsMap.get(person.id) || { lat: person.lat, lng: person.lng };
}

function getDistanceReferencePoint() {
  if (locationMode === 'city' && selectedCityId === 'tehran_center') {
    return publicHubSpot;
  }
  return mySpot;
}

function getDistanceReferenceLabel() {
  if (locationMode === 'city' && selectedCityId === 'tehran_center') {
    return 'از تهران';
  }
  if (locationMode === 'manual') return 'از دستی';
  if (locationMode === 'exact') return 'از دقیق';
  return `از ${getCityNameById(selectedCityId)}`;
}

function syncRadiusCircle() {
  if (ghost) {
    if (radiusCircle && circleLayer.hasLayer(radiusCircle)) {
      circleLayer.removeLayer(radiusCircle);
    }
    return;
  }

  const ringColor = locationMode === 'manual'
    ? '#facc15'
    : (locationMode === 'exact' ? '#2ecc71' : (isBoosted ? '#facc15' : '#38bdf8'));
  const centerPos = [mySpot.lat, mySpot.lng];

  if (!radiusCircle) {
    radiusCircle = L.circle(centerPos, {
      radius: radiusM,
      color: ringColor,
      fillColor: ringColor,
      fillOpacity: 0.12,
      weight: 1.6,
      dashArray: '5,5',
      interactive: false
    }).addTo(circleLayer);
  } else {
    if (!circleLayer.hasLayer(radiusCircle)) {
      radiusCircle.addTo(circleLayer);
    }
    const cur = radiusCircle.getLatLng();
    if (Math.abs(cur.lat - mySpot.lat) > 1e-7 || Math.abs(cur.lng - mySpot.lng) > 1e-7) {
      radiusCircle.setLatLng(centerPos);
    }
    if (radiusCircle.getRadius() !== radiusM) {
      radiusCircle.setRadius(radiusM);
    }
    radiusCircle.setStyle({
      color: ringColor,
      fillColor: ringColor,
      fillOpacity: 0.12
    });
  }
}

map.on('move resize', () => {
  syncRadiusCircle();
  updateSelfEdgeAnchor();
});

function updateSelfEdgeAnchor() {
  const anchor = document.getElementById('edgeSelfAnchor');
  const card = document.getElementById('mapCard');
  if (!anchor || !card || !mapPeekOpen || ghost) {
    if (anchor) anchor.classList.remove('show');
    return;
  }

  const w = card.clientWidth;
  const h = card.clientHeight;
  if (w <= 0 || h <= 0) return;

  const pt = map.latLngToContainerPoint([mySpot.lat, mySpot.lng]);
  const padLeft = 28;
  const padRight = 28;
  const padTop = 44;
  const padBottom = 112;

  const insideX = pt.x >= padLeft && pt.x <= (w - padRight);
  const insideY = pt.y >= padTop && pt.y <= (h - padBottom);

  if (insideX && insideY) {
    anchor.classList.remove('show');
    return;
  }

  const cx = w / 2;
  const cy = h / 2;
  const dx = pt.x - cx;
  const dy = pt.y - cy;

  const minX = padLeft;
  const maxX = Math.max(minX + 10, w - padRight);
  const minY = padTop;
  const maxY = Math.max(minY + 10, h - padBottom);

  let t = 1;
  if (dx > 0) t = Math.min(t, (maxX - cx) / dx);
  else if (dx < 0) t = Math.min(t, (minX - cx) / dx);

  if (dy > 0) t = Math.min(t, (maxY - cy) / dy);
  else if (dy < 0) t = Math.min(t, (minY - cy) / dy);

  const clampedX = Math.max(minX, Math.min(maxX, cx + dx * t));
  const clampedY = Math.max(minY, Math.min(maxY, cy + dy * t));

  const centerLatLng = map.getCenter();
  const d = distM({ lat: centerLatLng.lat, lng: centerLatLng.lng }, mySpot);
  const deg = (Math.atan2(dy, dx) * 180) / Math.PI + 90;

  anchor.classList.toggle('personal', locationMode === 'exact');
  anchor.classList.toggle('manual', locationMode === 'manual');
  anchor.style.left = `${Math.round(clampedX)}px`;
  anchor.style.top = `${Math.round(clampedY)}px`;
  document.getElementById('edgeDistText').textContent = `من • ${fmtDist(d)}`;
  document.getElementById('edgeArrow').style.transform = `rotate(${Math.round(deg)}deg)`;
  anchor.classList.add('show');
}

function panBackToMySpot() {
  closeMapPersonModal();
  map.panTo([mySpot.lat, mySpot.lng], { animate: true, duration: 0.35 });
}

function onMiniMapCardTap(e) {
  if (mapPeekOpen) return;
  if (e.target.closest('button')) return;
  toggleMapPeek();
}

function showMapToast(msg) {
  const el = document.getElementById('mapToast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
}

function applySpotAndScatterPeers(newLat, newLng, mode) {
  locationMode = mode;
  mySpot = {
    lat: Number(newLat.toFixed(5)),
    lng: Number(newLng.toFixed(5))
  };
  people.forEach((p, idx) => {
    const angle = (idx / people.length) * Math.PI * 2 + 0.3;
    const distDeg = 0.002 + (idx % 4) * 0.0018;
    p.lat = Number((mySpot.lat + Math.cos(angle) * distDeg).toFixed(5));
    p.lng = Number((mySpot.lng + Math.sin(angle) * distDeg).toFixed(5));
  });
}


function toggleCitySheet(forceState = null) {
  citySheetOpen = typeof forceState === 'boolean' ? forceState : !citySheetOpen;
  renderCitySheet();
}

function selectCityFromList(cityId) {
  if (cityId !== 'tehran_center' && !isVip) {
    notifyVipRequired('تغییر محدوده نقشه به شهر دیگر');
    return;
  }

  const city = cities.find(c => c.id === cityId);
  if (!city) return;

  selectedCityId = city.id;
  locationMode = 'city';
  mySpot = { lat: city.lat, lng: city.lng };
  ensureTehranShowcaseCoords();

  manualPickArmed = false;
  citySheetOpen = false;
  closeMapPersonModal();

  const targetZoom = radiusM >= 15000 ? 11 : (radiusM >= 6000 ? 12 : 15);
  map.flyTo([mySpot.lat, mySpot.lng], targetZoom, { animate: true, duration: 0.45 });
  renderAll();
  showMapToast(`🏙️ ${city.name}`);
}

function renderCitySheet() {
  const sheet = document.getElementById('citySheet');
  const btn = document.getElementById('citiesBtn');
  const grid = document.getElementById('cityGrid');
  const searchVal = (document.getElementById('citySearchInp')?.value || '').trim();

  btn.classList.toggle('active', citySheetOpen || locationMode === 'city');
  sheet.classList.toggle('show', citySheetOpen && mapPeekOpen);

  if (!citySheetOpen || !mapPeekOpen) return;

  const filtered = cities.filter(c => !searchVal || c.name.includes(searchVal));
  grid.innerHTML = filtered.map(c => {
    const isSelected = locationMode === 'city' && selectedCityId === c.id;
    const rosterCount = (cityRosterMap.get(c.id) || []).length;
    const vipLockBadge = (!isVip && c.id !== 'tehran_center') ? ' 👑' : '';
    return `
      <button class="city-chip ${isSelected ? 'selected' : ''}" onclick="selectCityFromList('${c.id}')">
        <span>${c.name}${vipLockBadge}</span>
        <span class="city-meta">لیست شهر: ${rosterCount}</span>
      </button>
    `;
  }).join('');
}

function activateExactLocation() {
  if (!isVip) {
    notifyVipRequired('لوکیشن دقیق');
    return;
  }
  manualPickArmed = false;

  const applyExact = (lat, lng) => {
    applySpotAndScatterPeers(lat, lng, 'exact');
    closeMapPersonModal();
    const targetZoom = radiusM >= 15000 ? 11 : (radiusM >= 6000 ? 12 : 15);
    map.flyTo([mySpot.lat, mySpot.lng], targetZoom, { animate: true, duration: 0.45 });
    renderAll();
    showMapToast('🎯 لوکیشن دقیق فعال شد');
  };

  if ('geolocation' in navigator) {
    navigator.geolocation.getCurrentPosition(
      (pos) => applyExact(pos.coords.latitude, pos.coords.longitude),
      () => applyExact(35.7575, 51.4099),
      { enableHighAccuracy: true, timeout: 4500, maximumAge: 0 }
    );
  } else {
    applyExact(35.7575, 51.4099);
  }
}

function armManualLocationPick() {
  if (!isVip) {
    notifyVipRequired('انتخاب دستی لوکیشن');
    return;
  }
  manualPickArmed = !manualPickArmed;
  renderLocationBottomBar();
  showMapToast(manualPickArmed ? '✋ روی نقشه ضربه بزنید تا نقطه دستی ثبت شود' : 'انتخاب دستی لغو شد');
}

function renderLocationBottomBar() {
  const pubBtn = document.getElementById('publicHubBtn');
  const exactBtn = document.getElementById('exactLocBtn');
  const manualBtn = document.getElementById('manualLocBtn');
  const cityBtn = document.getElementById('citiesBtn');

  pubBtn.classList.toggle('active', locationMode === 'city' && selectedCityId === 'tehran_center');
  exactBtn.classList.toggle('exact-on', locationMode === 'exact');
  manualBtn.classList.toggle('manual-on', locationMode === 'manual' && !manualPickArmed);
  manualBtn.classList.toggle('manual-armed', manualPickArmed);

  exactBtn.textContent = locationMode === 'exact' ? '🎯 دقیق ✓' : '🎯 دقیق';
  manualBtn.textContent = manualPickArmed ? '✋ ضربه روی مپ...' : (locationMode === 'manual' ? '✋ دستی ✓' : '✋ دستی');

  if (locationMode === 'city') {
    const c = cities.find(x => x.id === selectedCityId);
    cityBtn.textContent = `🏙️ ${c ? c.name : 'شهرها'}`;
  } else {
    cityBtn.textContent = '🏙️ شهرها';
  }
}

function getDirectionArrow(from, to) {
  const dLat = to.lat - from.lat;
  const dLng = to.lng - from.lng;
  const angle = (Math.atan2(dLng, dLat) * 180) / Math.PI;
  const norm = (angle + 360) % 360;
  const arrows = ['↑', '↗', '→', '↘', '↓', '↙', '←', '↖'];
  return arrows[Math.round(norm / 45) % 8];
}

function getMaxAllowedRadius() {
  return isVip ? VIP_MAX_RADIUS_M : FREE_MAX_RADIUS_M;
}

function formatRadiusText(m) {
  if (m >= 1000) {
    const km = m / 1000;
    return Number.isInteger(km) ? `${km}km` : `${km.toFixed(1)}km`;
  }
  return `${m}m`;
}


function getZoomRatio() {
  const minZ = map.getMinZoom();
  const maxZ = map.getMaxZoom();
  if (maxZ <= minZ) return 0;
  const ratio = (map.getZoom() - minZ) / (maxZ - minZ);
  return Math.max(0, Math.min(1, ratio));
}

function getZoomDisplayMode() {
  const r = getZoomRatio();
  if (r < 0.45) return 'fade';
  if (r < 0.62) return 'cluster';
  if (r < 0.72) return 'dot';
  return 'pin';
}

function updateZoomTopIndicator() {
  const pct = Math.round(getZoomRatio() * 100);
  const mode = getZoomDisplayMode();
  const pill = document.getElementById('zoomTopPill');
  pill.classList.remove('dot-state', 'pin-state', 'cluster-state', 'shielded');
  if (mode === 'cluster') {
    pill.classList.add('cluster-state');
    pill.textContent = `🔍 ${pct}% • #️⃣`;
  } else if (mode === 'dot') {
    pill.classList.add('dot-state');
    pill.textContent = `🔍 ${pct}% • ⚫`;
  } else if (mode === 'pin') {
    pill.classList.add('pin-state');
    pill.textContent = `🔍 ${pct}% • 🪪`;
  } else {
    pill.classList.add('shielded');
    pill.textContent = `🔍 ${pct}% • 👻`;
  }
}

map.on('zoom zoomend moveend', () => {
  updateZoomTopIndicator();
  syncRadiusCircle();
  renderMap();
});

function distM(a, b) {
  const R = 6371000;
  const toRad = (x) => (x * Math.PI) / 180;
  const x = Math.sin(toRad(b.lat - a.lat) / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(toRad(b.lng - a.lng) / 2) ** 2;
  return Math.round(2 * R * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x)));
}

function fmtDist(d) {
  if (d >= 1000) {
    const km = d / 1000;
    return km >= 10 ? `~${Math.round(km)}km` : `~${km.toFixed(1)}km`;
  }
  return `~${d}m`;
}


function makeSelfPulseIcon() {
  const modeCls = locationMode === 'manual' ? 'manual' : (locationMode === 'exact' ? 'exact' : '');
  return L.divIcon({
    className: '',
    html: `<div class="my-pulse-wrap ${modeCls}"><span class="my-pulse-ring"></span><span class="my-pulse-core"></span></div>`,
    iconSize: [22, 22],
    iconAnchor: [11, 11]
  });
}

function makeManualSpotBadgeIcon() {
  return L.divIcon({
    className: '',
    html: `<div class="manual-pin-tag">✋ دستی • ${mySpot.lat.toFixed(3)}, ${mySpot.lng.toFixed(3)}</div>`,
    iconSize: [120, 22],
    iconAnchor: [60, -14]
  });
}

function makePeerMapIcon(cls, mask, gIcon, isSpot, zoomMode) {
  const fadeCls = zoomMode === 'fade' ? 'zoom-fade' : '';
  if (zoomMode === 'dot') {
    return L.divIcon({
      className: '',
      html: `<div class="dot-pin ${cls} ${isSpot ? 'spotlight' : ''} ${fadeCls}"></div>`,
      iconSize: [11, 11],
      iconAnchor: [5.5, 5.5]
    });
  }
  return L.divIcon({
    className: '',
    html: `<div class="circle-pin ${cls} ${isSpot ? 'spotlight' : ''} ${fadeCls}">${mask}<span class="g-tag">${gIcon}</span></div>`,
    iconSize: [24, 24],
    iconAnchor: [12, 12]
  });
}

function buildNumericClusters(list) {
  const clusters = [];
  const visited = new Set();
  const clusterRadiusPx = 44;

  list.forEach((p, i) => {
    if (visited.has(p.id)) return;
    visited.add(p.id);
    const ptA = map.latLngToContainerPoint([p.lat, p.lng]);
    const group = [p];

    for (let j = i + 1; j < list.length; j++) {
      const q = list[j];
      if (visited.has(q.id)) continue;
      const ptB = map.latLngToContainerPoint([q.lat, q.lng]);
      if (Math.hypot(ptA.x - ptB.x, ptA.y - ptB.y) <= clusterRadiusPx) {
        visited.add(q.id);
        group.push(q);
      }
    }

    const avgLat = group.reduce((s, item) => s + item.lat, 0) / group.length;
    const avgLng = group.reduce((s, item) => s + item.lng, 0) / group.length;
    clusters.push({ lat: avgLat, lng: avgLng, count: group.length, lead: group[0] });
  });

  return clusters;
}

function renderMap() {
  markerLayer.clearLayers();
  peerMarkers.clear();
  myMarker = null;
  manualSpotBadgeMarker = null;

  syncRadiusCircle();

  const zoomMode = getZoomDisplayMode();
  const isHidden = zoomMode === 'fade';

  if (!ghost) {
    const selfIcon = makeSelfPulseIcon();
    myMarker = L.marker([mySpot.lat, mySpot.lng], {
      icon: selfIcon,
      zIndexOffset: 300,
      interactive: mapPeekOpen
    }).addTo(markerLayer);

    if (locationMode === 'manual') {
      manualSpotBadgeMarker = L.marker([mySpot.lat, mySpot.lng], {
        icon: makeManualSpotBadgeIcon(),
        zIndexOffset: 320,
        interactive: false
      }).addTo(markerLayer);
    }
  }

  const inRadius = getInRadiusPeople();
  if (inRadius.length && !inRadius.some(p => p.id === spotlightId)) {
    spotlightId = inRadius[0].id;
  }

  if (zoomMode === 'cluster') {
    const clusters = buildNumericClusters(inRadius);
    clusters.forEach(cl => {
      const label = cl.count > 1 ? String(cl.count) : '1';
      const icon = L.divIcon({
        className: '',
        html: `<div class="count-cluster-pin">${label}</div>`,
        iconSize: [28, 28],
        iconAnchor: [14, 14]
      });
      const m = L.marker([cl.lat, cl.lng], {
        icon,
        zIndexOffset: 350,
        interactive: mapPeekOpen
      }).addTo(markerLayer);
      m.on('click', (ev) => {
        L.DomEvent.stopPropagation(ev);
        if (mapPeekOpen) {
          map.setZoom(Math.min(map.getMaxZoom(), map.getZoom() + 2), { animate: true });
        }
      });
    });
    updateSelfEdgeAnchor();
    return;
  }

  inRadius.forEach(p => {
    const gClass = p.gender === 'm' ? 'male' : 'female';
    const gIcon = p.gender === 'm' ? '♂️' : '♀️';
    const isSpot = p.id === spotlightId;
    const icon = makePeerMapIcon(gClass, p.mask, gIcon, isSpot, zoomMode);
    const zOffset = isHidden ? 0 : (isSpot ? 450 : 100);

    const m = L.marker([p.lat, p.lng], {
      icon,
      zIndexOffset: zOffset,
      interactive: mapPeekOpen && !isHidden
    }).addTo(markerLayer);
    m.on('click', (ev) => {
      L.DomEvent.stopPropagation(ev);
      if (mapPeekOpen && getZoomDisplayMode() !== 'fade') {
        openMapPersonModal(p.id);
      }
    });
    peerMarkers.set(p.id, m);
  });

  updateSelfEdgeAnchor();
}

