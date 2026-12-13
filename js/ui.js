function toggleMapPeek() {
  mapPeekOpen = !mapPeekOpen;
  closeMapPersonModal();

  if (!mapPeekOpen) {
    citySheetOpen = false;
    manualPickArmed = false;
    document.getElementById('mapToast').classList.remove('show');
  }

  document.getElementById('appRoot').classList.toggle('peek-map', mapPeekOpen);
  const btn = document.getElementById('winResizeBtn');
  const svg = document.getElementById('winResizeIcon');
  btn.classList.toggle('active', mapPeekOpen);

  if (mapPeekOpen) {
    svg.innerHTML = `
      <rect x="4.5" y="2" width="9" height="9" rx="1.2"></rect>
      <path d="M2.5 5.5v7.5a1 1 0 0 0 1 1h7.5"></path>
    `;
  } else {
    svg.innerHTML = `
      <rect x="2.5" y="2.5" width="11" height="11" rx="1.5"></rect>
    `;
  }

  renderCitySheet();
  renderLocationBottomBar();

  setTimeout(() => {
    map.invalidateSize({ animate: false });
    syncRadiusCircle();
    renderMap();
    updateSelfEdgeAnchor();
  }, 60);
}

function openMapPersonModal(id) {
  if (!mapPeekOpen) return;
  const list = getInRadiusPeople();
  const p = list.find(x => x.id === id);
  if (!p || blocked.has(id)) return;
  spotlightId = id;
  mapModalPersonId = id;
  showcaseMapToPerson(p);
  updateMapSpotlightOnly();
  highlightSlideCards();
  renderMapPersonModal();
}

function stepMapModalPerson(dir) {
  const list = getInRadiusPeople();
  if (!list.length) return;
  const idx = Math.max(0, list.findIndex(x => x.id === (mapModalPersonId || spotlightId)));
  const next = list[(idx + dir + list.length) % list.length];
  openMapPersonModal(next.id);
}

function closeMapPersonModal() {
  mapModalPersonId = null;
  renderMapPersonModal();
}

function openPeerProfile(id) {
  const p = people.find(x => x.id === id);
  if (!p || blocked.has(id)) return;
  viewedPeerProfileId = id;
  closeMapPersonModal();
  renderPeerProfileSheet();
}

function closePeerProfile() {
  viewedPeerProfileId = null;
  renderPeerProfileSheet();
}

function renderPeerProfileSheet() {
  const sheet = document.getElementById('peerProfileSheet');
  if (!viewedPeerProfileId) {
    sheet.classList.remove('show');
    sheet.innerHTML = '';
    return;
  }

  const raw = people.find(x => x.id === viewedPeerProfileId);
  if (!raw || blocked.has(raw.id)) {
    viewedPeerProfileId = null;
    sheet.classList.remove('show');
    return;
  }

  const coords = getPersonEffectiveCoords(raw);
  const refPt = getDistanceReferencePoint();
  const d = distM(refPt, coords);
  const arrow = getDirectionArrow(refPt, coords);
  const gCls = raw.gender === 'm' ? 'male' : 'female';
  const gIcon = raw.gender === 'm' ? '♂️' : '♀️';
  const homeCityName = getCityNameById(raw.homeCityId);

  const statusText = raw.state === 'accepted'
    ? '🔓 تاییدشده'
    : (raw.state === 'out'
      ? '⏳ درخواست ارسال‌شده'
      : (raw.state === 'in' && acceptRequests ? '📩 درخواست ورودی' : '🔒 در انتظار ارتباط'));

  let primaryBtns = '';
  if (raw.state === 'accepted') {
    primaryBtns = `<button class="btn ok" onclick="openDmFromPeerProfile('${raw.id}')">💬 ورود به پیوی</button>`;
  } else if (raw.state === 'in' && acceptRequests) {
    primaryBtns = `
      <button class="btn ok" onclick="decideDm('${raw.id}',true);renderPeerProfileSheet()">✓ تایید درخواست</button>
      <button class="btn no" onclick="decideDm('${raw.id}',false);renderPeerProfileSheet()">✕ رد</button>
    `;
  } else if (raw.state === 'out') {
    primaryBtns = `<button class="btn" disabled>⏳ در انتظار تایید</button>`;
  } else {
    primaryBtns = `<button class="btn ok" onclick="requestFromPeerProfile('${raw.id}')">🔒 ارسال درخواست</button>`;
  }

  sheet.classList.add('show');
  sheet.innerHTML = `
    <div>
      <div class="pps-top">
        <span>👤 پروفایل کاربر</span>
        <button class="mini-act" onclick="closePeerProfile()">✕</button>
      </div>
      <div class="pps-hero">
        <div class="pps-avatar ${gCls}">${raw.mask}<span class="g-tag">${gIcon}</span></div>
        <div class="pps-name">${raw.name} ${raw.mood || ''}</div>
        <div class="pps-badges">
          <span class="pps-pill">${gIcon} ${raw.gender === 'm' ? 'آقا' : 'خانم'}</span>
          <span class="pps-pill">🏙️ شهر: ${homeCityName}</span>
          <span class="pps-pill">${fmtDist(d)} ${arrow} (${getDistanceReferenceLabel()})</span>
          <span class="pps-pill">${statusText}</span>
        </div>
      </div>
    </div>
    <div class="pps-actions">
      ${primaryBtns}
      <button class="btn" onclick="locatePeerOnMap('${raw.id}')">🗺️ نمایش روی نقشه</button>
      <button class="btn no" onclick="blockPerson('${raw.id}');closePeerProfile()">🚫 مسدود</button>
    </div>
  `;
}

function requestFromPeerProfile(id) {
  const raw = people.find(x => x.id === id);
  if (!raw) return;
  raw.state = 'out';
  sendPayloadToBot('connection_request_sent', { target_id: id });
  renderAll();
  renderPeerProfileSheet();
}

function openDmFromPeerProfile(id) {
  closePeerProfile();
  if (mapPeekOpen) toggleMapPeek();
  setSectionTab('dm');
  selectDmThread(id);
}

function locatePeerOnMap(id) {
  const raw = people.find(x => x.id === id);
  if (!raw) return;
  const coords = getPersonEffectiveCoords(raw);
  spotlightId = id;
  closePeerProfile();
  if (!mapPeekOpen) toggleMapPeek();
  map.flyTo([coords.lat, coords.lng], 15, { animate: true, duration: 0.35 });
  openMapPersonModal(id);
}

function renderMapPersonModal() {
  const wrap = document.getElementById('mapModalWrap');
  const modal = document.getElementById('mapPersonModal');
  if (!mapModalPersonId || !mapPeekOpen) {
    wrap.classList.remove('show');
    modal.innerHTML = '';
    return;
  }
  const p = getInRadiusPeople().find(x => x.id === mapModalPersonId);
  if (!p || blocked.has(p.id)) {
    mapModalPersonId = null;
    wrap.classList.remove('show');
    return;
  }

  const refPt = getDistanceReferencePoint();
  const arrow = getDirectionArrow(refPt, p);
  const gIcon = p.gender === 'm' ? '♂️' : '♀️';

  let actionBtns = `<button class="mini-act ok" onclick="openPeerProfile('${p.id}')">👤</button>`;
  if (p.state === 'none') {
    actionBtns += `<button class="mini-act" onclick="handleModalRequest('${p.id}')">🔒</button>`;
  } else if (p.state === 'out') {
    actionBtns += `<button class="mini-act" disabled>⏳</button>`;
  } else if (p.state === 'in' && acceptRequests) {
    actionBtns += `<button class="mini-act ok" onclick="decideDm('${p.id}',true);renderMapPersonModal()">✓</button><button class="mini-act no" onclick="decideDm('${p.id}',false);renderMapPersonModal()">✕</button>`;
  } else if (p.state === 'accepted') {
    actionBtns += `<button class="mini-act ok" onclick="openDmFromModal('${p.id}')">💬</button>`;
  }

  wrap.classList.add('show');
  modal.innerHTML = `
    <button class="mpm-close" onclick="closeMapPersonModal()">✕</button>
    <div class="mpm-avatar" onclick="openPeerProfile('${p.id}')" title="باز کردن پروفایل">${p.mask}<span class="g-tag">${gIcon}</span></div>
    <div class="mpm-info">
      <div class="mpm-name" onclick="openPeerProfile('${p.id}')">${p.name} ${p.mood || ''} • ${getCityNameById(p.homeCityId)}</div>
      <div class="mpm-meta">${fmtDist(p.d)} ${arrow} ${getDistanceReferenceLabel()}</div>
    </div>
    <div class="mpm-actions">
      ${actionBtns}
      <button class="mini-act no" onclick="blockPerson('${p.id}');closeMapPersonModal()">🚫</button>
    </div>
  `;
}

function handleModalRequest(id) {
  oneTapCard(id);
  renderMapPersonModal();
}

function openDmFromModal(id) {
  closeMapPersonModal();
  if (mapPeekOpen) toggleMapPeek();
  setSectionTab('dm');
  selectDmThread(id);
}


function onRadiusSliderInput(val) {
  const maxR = getMaxAllowedRadius();
  const raw = Number(val);
  radiusM = Math.max(600, Math.min(maxR, raw));
  renderAll();
}

function renderRadiusLeverUI() {
  const maxR = getMaxAllowedRadius();
  if (radiusM > maxR) radiusM = maxR;
  const box = document.getElementById('leverBox');
  const slider = document.getElementById('radiusSlider');
  box.classList.toggle('vip-rad', isVip);
  slider.max = String(maxR);
  slider.step = isVip ? '500' : '100';
  slider.value = String(radiusM);
  document.getElementById('radLabel').textContent = formatRadiusText(radiusM);
  document.getElementById('radCapTag').textContent = isVip ? '/20km 👑' : '/3km';
}

function getLocationModeLabel() {
  const homeCityLabel = getCityNameById(myHomeCityId);
  if (ghost) return `👻 ${homeCityLabel}`;
  if (locationMode === 'exact') return `🎯 دقیق (${homeCityLabel})`;
  if (locationMode === 'manual') return `✋ دستی (${homeCityLabel})`;
  return `🗺️ مپ تهران • ${homeCityLabel}`;
}

function setMyHomeCity(cityId) {
  if (!cities.some(c => c.id === cityId)) return;
  myHomeCityId = cityId;
  rebuildCityRosters();
  renderAppProfileUI();
  renderCitySheet();
  showMapToast(`🏙️ شهر پروفایل: ${getCityNameById(myHomeCityId)}`);
}

function renderAppProfileUI() {
  const chip = document.getElementById('appProfileChip');
  const avatar = document.getElementById('chipAvatar');
  const nameText = document.getElementById('chipNameText');
  const moodBadge = document.getElementById('chipMoodBadge');
  const tierBadge = document.getElementById('chipTierBadge');
  const sub = document.getElementById('chipStatusSub');
  const drawer = document.getElementById('profileDrawer');
  const tierBtn = document.getElementById('tierToggleBtn');
  const boostBtn = document.getElementById('boostToggleBtn');
  const reqBtn = document.getElementById('reqToggleBtn');
  const gBtn = document.getElementById('myGenderBtn');
  const ghBtn = document.getElementById('ghostBtn');

  avatar.textContent = ghost ? '👻' : myMask;
  avatar.classList.toggle('boosted', isBoosted && !ghost);
  avatar.style.borderColor = ghost
    ? '#94a3b8'
    : (isBoosted ? '#facc15' : (locationMode === 'manual' ? '#facc15' : (locationMode === 'exact' ? '#2ecc71' : '#38bdf8')));
  nameText.textContent = myName || 'پروفایل';
  moodBadge.textContent = myMood;
  tierBadge.textContent = isVip ? '👑' : '👤';
  sub.textContent = `${myGender === 'm' ? '♂️' : '♀️'} • ${getLocationModeLabel()}`;

  chip.classList.toggle('open', profileDrawerOpen);
  chip.classList.toggle('vip', isVip);
  drawer.classList.toggle('show', profileDrawerOpen);

  const nameInp = document.getElementById('profileNameInp');
  if (document.activeElement !== nameInp) {
    nameInp.value = myName;
  }

  const homeSel = document.getElementById('homeCitySelect');
  homeSel.innerHTML = cities.map(c => `<option value="${c.id}">${c.name}</option>`).join('');
  homeSel.value = myHomeCityId;

  const moodPicker = document.getElementById('moodPicker');
  moodPicker.innerHTML = moods.map(m => `
    <button class="mood-opt ${m === myMood ? 'picked' : ''}" onclick="selectMood('${m}')">${m}</button>
  `).join('');

  tierBtn.classList.toggle('vip-active', isVip);
  tierBtn.textContent = isVip ? '👑 ویژه' : '👤 عادی';

  boostBtn.classList.toggle('active', isBoosted);
  boostBtn.textContent = isBoosted ? '⚡ بوست ۳۰م' : '⚡ بوست';

  reqBtn.classList.remove('req-on', 'req-off');
  if (acceptRequests) {
    reqBtn.classList.add('req-on');
    reqBtn.textContent = '📩 باز';
  } else {
    reqBtn.classList.add('req-off');
    reqBtn.textContent = '🔕 بسته';
  }

  gBtn.textContent = myGender === 'm' ? '♂️' : '♀️';
  gBtn.classList.toggle('m-on', myGender === 'm');
  gBtn.classList.toggle('f-on', myGender === 'f');

  ghBtn.classList.toggle('on', ghost);
  ghBtn.textContent = ghost ? '👻 روح' : '👁️ ظاهر';

  const picker = document.getElementById('maskPicker');
  picker.innerHTML = '';
  masks.forEach((m, idx) => {
    const b = document.createElement('button');
    b.className = `mask-opt ${idx === maskIdx ? 'picked' : ''}`;
    b.textContent = m.icon;
    b.onclick = () => selectMask(idx);
    picker.appendChild(b);
  });

  renderCitySheet();
  renderLocationBottomBar();
  renderRadiusLeverUI();
}

function toggleAcceptRequests() {
  acceptRequests = !acceptRequests;
  if (!acceptRequests) reqSheetOpen = false;
  renderAppProfileUI();
  renderSlides();
  renderReqSheet();
  renderChat();
}

function updateMyName(val) {
  myName = cleanText(val).slice(0, 16) || 'پروفایل';
  document.getElementById('chipNameText').textContent = myName;
}

function selectMood(m) {
  myMood = m;
  renderAppProfileUI();
}

function toggleSpotlightBoost() {
  if (!isVip) {
    notifyVipRequired('بوست پروفایل');
    return;
  }
  isBoosted = !isBoosted;
  renderAppProfileUI();
  renderMap();
}

function toggleAccountTier() {
  isVip = !isVip;
  manualPickArmed = false;
  if (!isVip) {
    isBoosted = false;
    if (masks[maskIdx] && masks[maskIdx].vipOnly) {
      maskIdx = 0;
      myMask = masks[0].icon;
    }
    if (radiusM > FREE_MAX_RADIUS_M) {
      radiusM = FREE_MAX_RADIUS_M;
    }
    if (locationMode === 'exact' || locationMode === 'manual' || selectedCityId !== 'tehran_center') {
      locationMode = 'city';
      selectedCityId = 'tehran_center';
      mySpot = { lat: publicHubSpot.lat, lng: publicHubSpot.lng };
      ensureTehranShowcaseCoords();
      map.flyTo([mySpot.lat, mySpot.lng], 15, { duration: 0.45 });
    }
  }
  renderAll();
}

function recenterToPublicSpot() {
  manualPickArmed = false;
  locationMode = 'city';
  selectedCityId = 'tehran_center';
  mySpot = { lat: publicHubSpot.lat, lng: publicHubSpot.lng };
  ensureTehranShowcaseCoords();
  closeMapPersonModal();

  const targetZoom = radiusM >= 15000 ? 11 : (radiusM >= 6000 ? 12 : 15);
  map.flyTo([mySpot.lat, mySpot.lng], targetZoom, { animate: true, duration: 0.4 });
  renderAll();
  showMapToast('🏛️ تهران مرکز');
}

function renderFilterToggleUI() {
  const btn = document.getElementById('filterToggleBtn');
  btn.classList.remove('active', 'm-on', 'f-on');
  if (genderFilter === 'all') {
    btn.textContent = '♂️♀️';
    btn.classList.add('active');
  } else if (genderFilter === 'm') {
    btn.textContent = '♂️';
    btn.classList.add('m-on');
  } else {
    btn.textContent = '♀️';
    btn.classList.add('f-on');
  }
}

function cycleFilter() {
  const nextIdx = (filterModes.indexOf(genderFilter) + 1) % filterModes.length;
  setFilter(filterModes[nextIdx]);
}

function toggleProfileDrawer(forceState = null) {
  profileDrawerOpen = typeof forceState === 'boolean' ? forceState : !profileDrawerOpen;
  if (profileDrawerOpen) reqSheetOpen = false;
  renderAppProfileUI();
  renderReqSheet();
}

function selectMask(idx) {
  const safeIdx = ((idx % masks.length) + masks.length) % masks.length;
  if (masks[safeIdx].vipOnly && !isVip) {
    notifyVipRequired('این ماسک');
    return;
  }
  maskIdx = safeIdx;
  myMask = masks[maskIdx].icon;
  renderAppProfileUI();
  renderMap();
}


function getInRadiusPeople() {
  const refPt = getDistanceReferencePoint();
  return people
    .filter(p => !blocked.has(p.id))
    .map(p => {
      const coords = getPersonEffectiveCoords(p);
      return {
        ...p,
        lat: coords.lat,
        lng: coords.lng,
        d: distM(refPt, coords)
      };
    })
    .filter(p => p.d <= radiusM)
    .filter(p => genderFilter === 'all' || p.gender === genderFilter)
    .sort((a, b) => a.d - b.d);
}

function getIncomingRequests() {
  if (!acceptRequests) return [];
  return people.filter(p => !blocked.has(p.id) && p.state === 'in');
}

function getDmThreads() {
  return people.filter(p => !blocked.has(p.id) && p.state === 'accepted');
}

function getNearestLoopCard(track, id) {
  const matches = [...track.querySelectorAll(`.chic-card[data-id="${id}"]`)];
  if (!matches.length) return null;
  const tRect = track.getBoundingClientRect();
  const tCenter = tRect.left + tRect.width / 2;
  let best = matches[0];
  let bestDist = Infinity;
  for (const c of matches) {
    const r = c.getBoundingClientRect();
    const d = Math.abs((r.left + r.width / 2) - tCenter);
    if (d < bestDist) {
      bestDist = d;
      best = c;
    }
  }
  return best;
}

function computeCenteredScrollLeft(track, card) {
  const tRect = track.getBoundingClientRect();
  const cRect = card.getBoundingClientRect();
  const deltaCenter = (cRect.left + cRect.width / 2) - (tRect.left + tRect.width / 2);
  return track.scrollLeft + deltaCenter;
}

function normalizeInfiniteLoop() {
  const track = document.getElementById('slideTrack');
  const list = getInRadiusPeople();
  if (list.length <= 1) return 0;
  const cards = [...track.querySelectorAll('.chic-card')];
  const n = list.length;
  if (cards.length < n * LOOP_COPIES) return 0;

  const tRect = track.getBoundingClientRect();
  const tCenter = tRect.left + tRect.width / 2;
  let activeIdx = 0;
  let minDist = Infinity;
  cards.forEach((c, idx) => {
    const r = c.getBoundingClientRect();
    const d = Math.abs((r.left + r.width / 2) - tCenter);
    if (d < minDist) {
      minDist = d;
      activeIdx = idx;
    }
  });

  const cycle = Math.floor(activeIdx / n);
  if (cycle <= 1 || cycle >= LOOP_COPIES - 2) {
    const offsetInCycle = activeIdx % n;
    const targetMiddleCard = cards[CENTER_CYCLE * n + offsetInCycle];
    if (targetMiddleCard) {
      const prevScroll = track.scrollLeft;
      const nextScroll = computeCenteredScrollLeft(track, targetMiddleCard);
      track.scrollLeft = nextScroll;
      return nextScroll - prevScroll;
    }
  }
  return 0;
}

function showcaseMapToPerson(p) {
  if (!p) return;
  const coords = (typeof p.lat === 'number' && typeof p.lng === 'number')
    ? { lat: p.lat, lng: p.lng }
    : getPersonEffectiveCoords(p);
  map.panTo([coords.lat, coords.lng], { animate: true, duration: 0.3, easeLinearity: 0.25 });
}

function lockSpotlightInCenter(id, durationMs = 150, specificCard = null) {
  const track = document.getElementById('slideTrack');
  const card = specificCard || getNearestLoopCard(track, id);
  if (!card) return;
  if (animFrameId) cancelAnimationFrame(animFrameId);

  const startLeft = track.scrollLeft;
  const targetLeft = computeCenteredScrollLeft(track, card);
  const diff = targetLeft - startLeft;

  if (Math.abs(diff) < 0.5 || durationMs <= 0) {
    track.scrollLeft = targetLeft;
    normalizeInfiniteLoop();
    return;
  }

  const startTime = performance.now();

  function step(now) {
    const t = Math.min(1, (now - startTime) / durationMs);
    const eased = 1 - Math.pow(1 - t, 3);
    track.scrollLeft = startLeft + diff * eased;
    if (t < 1) {
      animFrameId = requestAnimationFrame(step);
    } else {
      animFrameId = null;
      normalizeInfiniteLoop();
    }
  }
  animFrameId = requestAnimationFrame(step);
}

function liftPersonOnMap(id, pan = true, center = true, durationMs = 150, specificCard = null) {
  const list = getInRadiusPeople();
  const p = list.find(x => x.id === id) || list[0];
  const changed = spotlightId !== (p ? p.id : '');
  spotlightId = p ? p.id : '';
  if (p) {
    if (pan && changed) showcaseMapToPerson(p);
    if (center) lockSpotlightInCenter(p.id, durationMs, specificCard);
  }
  if (changed) {
    updateMapSpotlightOnly();
    highlightSlideCards();
    updateSlideButtons();
  }
}

function jumpSlide(dir, stepDuration = 140) {
  normalizeInfiniteLoop();
  const list = getInRadiusPeople();
  if (!list.length) return;
  const n = list.length;
  const idx = Math.max(0, list.findIndex(p => p.id === spotlightId));
  const nextIdx = (idx + dir + n) % n;
  const target = list[nextIdx];

  const track = document.getElementById('slideTrack');
  const cards = [...track.querySelectorAll('.chic-card')];
  let targetCard = null;
  if (cards.length >= n * LOOP_COPIES) {
    const targetDomIdx = CENTER_CYCLE * n + idx + dir;
    targetCard = cards[targetDomIdx] || null;
  }
  liftPersonOnMap(target.id, true, true, stepDuration, targetCard);
}

function stopStepHold() {
  clearTimeout(holdDelayTimer);
  clearInterval(holdRepeatTimer);
  holdDelayTimer = null;
  holdRepeatTimer = null;
  activeHoldDir = 0;
  document.getElementById('prevSlideBtn').classList.remove('holding');
  document.getElementById('nextSlideBtn').classList.remove('holding');
}

function bindStepButton(btnEl, dir) {
  btnEl.addEventListener('pointerdown', (e) => {
    if (btnEl.disabled) return;
    e.preventDefault();
    stopStepHold();
    activeHoldDir = dir;
    btnEl.classList.add('holding');
    jumpSlide(dir, 140);

    holdDelayTimer = setTimeout(() => {
      if (activeHoldDir !== dir) return;
      holdRepeatTimer = setInterval(() => {
        if (activeHoldDir !== dir) return;
        jumpSlide(dir, 75);
      }, 95);
    }, 260);
  });
}

bindStepButton(document.getElementById('prevSlideBtn'), -1);
bindStepButton(document.getElementById('nextSlideBtn'), 1);
window.addEventListener('pointerup', stopStepHold);
window.addEventListener('pointercancel', stopStepHold);

function updateSlideButtons() {
  const list = getInRadiusPeople();
  const disabled = list.length <= 1;
  document.getElementById('prevSlideBtn').disabled = disabled;
  document.getElementById('nextSlideBtn').disabled = disabled;
  if (disabled) stopStepHold();
}

function getClosestCardToTrackCenter() {
  const track = document.getElementById('slideTrack');
  const cards = [...track.querySelectorAll('.chic-card')];
  if (!cards.length) return null;
  const tRect = track.getBoundingClientRect();
  const trackCenter = tRect.left + tRect.width / 2;
  let bestCard = cards[0];
  let bestDist = Infinity;
  for (const c of cards) {
    const r = c.getBoundingClientRect();
    const dist = Math.abs((r.left + r.width / 2) - trackCenter);
    if (dist < bestDist) {
      bestDist = dist;
      bestCard = c;
    }
  }
  return bestCard;
}

const slideTrackEl = document.getElementById('slideTrack');

slideTrackEl.addEventListener('pointerdown', (e) => {
  if (e.target.closest('button')) return;
  stopStepHold();
  if (animFrameId) {
    cancelAnimationFrame(animFrameId);
    animFrameId = null;
  }
  normalizeInfiniteLoop();
  dragActive = true;
  dragPointerId = e.pointerId;
  dragStartX = e.clientX;
  lastClientX = e.clientX;
  lastMoveTime = performance.now();
  dragStartScrollLeft = slideTrackEl.scrollLeft;
  velocityPxPerMs = 0;
});

window.addEventListener('pointermove', (e) => {
  if (!dragActive || (dragPointerId !== null && e.pointerId !== dragPointerId)) return;
  const now = performance.now();
  const dt = Math.max(1, now - lastMoveTime);
  const dx = e.clientX - dragStartX;
  const instDx = e.clientX - lastClientX;

  velocityPxPerMs = velocityPxPerMs * 0.4 + (instDx / dt) * 0.6;
  lastClientX = e.clientX;
  lastMoveTime = now;

  slideTrackEl.scrollLeft = dragStartScrollLeft - dx;
  const shift = normalizeInfiniteLoop();
  if (shift !== 0) {
    dragStartScrollLeft += shift;
  }

  const liveCenterCard = getClosestCardToTrackCenter();
  if (liveCenterCard && liveCenterCard.dataset.id !== spotlightId) {
    liftPersonOnMap(liveCenterCard.dataset.id, true, false, 0);
  }
});

function runFlickInertiaAndSnap() {
  const list = getInRadiusPeople();
  if (!list.length) return;

  let vx = -velocityPxPerMs * 18;
  const friction = 0.92;

  function step() {
    slideTrackEl.scrollLeft += vx;
    normalizeInfiniteLoop();
    vx *= friction;

    const liveCenterCard = getClosestCardToTrackCenter();
    if (liveCenterCard && liveCenterCard.dataset.id !== spotlightId) {
      liftPersonOnMap(liveCenterCard.dataset.id, true, false, 0);
    }

    if (Math.abs(vx) > 0.8) {
      animFrameId = requestAnimationFrame(step);
    } else {
      animFrameId = null;
      const bestCard = getClosestCardToTrackCenter();
      if (bestCard) {
        liftPersonOnMap(bestCard.dataset.id, true, true, 150, bestCard);
      } else {
        normalizeInfiniteLoop();
      }
    }
  }

  if (Math.abs(vx) > 1.5) {
    animFrameId = requestAnimationFrame(step);
  } else {
    const bestCard = getClosestCardToTrackCenter();
    if (bestCard) {
      liftPersonOnMap(bestCard.dataset.id, true, true, 150, bestCard);
    }
  }
}

function finishManualDrag(e) {
  if (!dragActive) return;
  if (e && dragPointerId !== null && e.pointerId !== dragPointerId) return;
  dragActive = false;
  dragPointerId = null;
  runFlickInertiaAndSnap();
}

window.addEventListener('pointerup', finishManualDrag);
window.addEventListener('pointercancel', finishManualDrag);

function highlightSlideCards() {
  document.querySelectorAll('.chic-card').forEach(c => {
    c.classList.toggle('spotlight', c.dataset.id === spotlightId);
  });
}

function updateMapSpotlightOnly() {
  const zoomMode = getZoomDisplayMode();
  if (zoomMode === 'cluster') return;
  const isHidden = zoomMode === 'fade';
  const inRadius = getInRadiusPeople();
  inRadius.forEach(p => {
    const m = peerMarkers.get(p.id);
    if (!m) return;
    const gClass = p.gender === 'm' ? 'male' : 'female';
    const gIcon = p.gender === 'm' ? '♂️' : '♀️';
    const isSpot = p.id === spotlightId;
    m.setIcon(makePeerMapIcon(gClass, p.mask, gIcon, isSpot, zoomMode));
    m.setZIndexOffset(isHidden ? 0 : (isSpot ? 450 : 100));
  });
}

map.on('click', (e) => {
  if (!mapPeekOpen) return;
  if (mapModalPersonId) {
    closeMapPersonModal();
    return;
  }
  if (!manualPickArmed) return;
  if (!isVip) {
    manualPickArmed = false;
    notifyVipRequired('انتخاب دستی لوکیشن');
    renderLocationBottomBar();
    return;
  }
  manualPickArmed = false;
  applySpotAndScatterPeers(e.latlng.lat, e.latlng.lng, 'manual');
  map.panTo([mySpot.lat, mySpot.lng], { animate: true, duration: 0.3 });
  renderAll();
  showMapToast('✋ نقطه دستی روی نقشه مشخص شد');
});

function cleanText(raw) {
  return raw
    .replace(/@[\w\d_.]+/g, '🚫')
    .replace(/https?:\/\/\S+|www\.\S+/gi, '🚫')
    .replace(/(\+?\d[\d\s\-]{6,}\d)/g, '🚫')
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '🚫')
    .trim();
}

function toggleMyGender() {
  myGender = myGender === 'm' ? 'f' : 'm';
  renderAppProfileUI();
}

function setFilter(f) {
  genderFilter = f;
  renderFilterToggleUI();
  const list = getInRadiusPeople();
  if (list.length && !list.some(p => p.id === spotlightId)) {
    spotlightId = list[0].id;
  }
  renderAll();
}

function toggleGhost() {
  ghost = !ghost;
  renderAppProfileUI();
  syncRadiusCircle();
  renderMap();
}

function setSectionTab(tabName) {
  activeTab = tabName;
  reqSheetOpen = tabName === 'alerts';
  document.getElementById('tabDm').classList.toggle('active', tabName === 'dm');
  document.getElementById('tabGroup').classList.toggle('active', tabName === 'group');
  document.getElementById('tabAlerts').classList.toggle('active', tabName === 'alerts');
  document.getElementById('dmVSlide').style.display = tabName === 'dm' ? 'flex' : 'none';
  renderReqSheet();
  renderDmVSlide();
  renderChat();
}

function renderReqSheet() {
  const sheet = document.getElementById('reqSheet');
  const reqs = getIncomingRequests();
  if (!reqSheetOpen || activeTab !== 'alerts') {
    sheet.classList.remove('show');
    sheet.innerHTML = '';
    return;
  }

  sheet.classList.add('show');
  if (!reqs.length) {
    sheet.innerHTML = `<div class="req-item"><span>🔔 اعلان یا درخواست جدیدی وجود ندارد</span></div>`;
    return;
  }

  sheet.innerHTML = reqs.map(p => `
    <div class="req-item">
      <div class="req-user" onclick="openPeerProfile('${p.id}')">
        <span>${p.mask}</span>
        <span>${p.name}</span>
      </div>
      <div class="acts">
        <button class="mini-act" onclick="openPeerProfile('${p.id}')">👤</button>
        <button class="mini-act ok" onclick="decideDm('${p.id}',true)">✓</button>
        <button class="mini-act no" onclick="decideDm('${p.id}',false)">✕</button>
      </div>
    </div>
  `).join('');
}

function selectDmThread(id, cardBtn = null) {
  if (blocked.has(id)) return;
  const p = people.find(x => x.id === id);
  if (!p || p.state !== 'accepted') return;
  activeTab = 'dm';
  reqSheetOpen = false;
  activeDmId = id;
  document.getElementById('tabDm').classList.add('active');
  document.getElementById('tabGroup').classList.remove('active');
  document.getElementById('tabAlerts').classList.remove('active');
  document.getElementById('dmVSlide').style.display = 'flex';
  if (cardBtn) cardBtn.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  renderReqSheet();
  renderDmVSlide();
  renderChat();
}

function oneTapCard(id, cardEl = null) {
  const list = getInRadiusPeople();
  const effectivePerson = list.find(x => x.id === id);
  const rawPerson = people.find(x => x.id === id);
  if (!rawPerson || blocked.has(id)) return;
  spotlightId = id;
  showcaseMapToPerson(effectivePerson || rawPerson);

  if (rawPerson.state === 'none' || (rawPerson.state === 'in' && !acceptRequests)) {
    rawPerson.state = 'out';
    sendPayloadToBot('connection_request_sent', { target_id: id });
  } else if (rawPerson.state === 'accepted') {
    activeDmId = id;
    setSectionTab('dm');
  }
  renderAll();
  lockSpotlightInCenter(id, 150, cardEl);
}

function decideDm(id, ok) {
  const p = people.find(x => x.id === id);
  if (!p) return;
  p.state = ok ? 'accepted' : 'none';
  spotlightId = id;
  if (ok) {
    activeDmId = id;
    reqSheetOpen = false;
    dmMsgs.push({ peerId: p.id, who: p.mask, g: p.gender, mine: false, text: '🔓 • ✓' });
    setSectionTab('dm');
  } else {
    renderAll();
  }
  lockSpotlightInCenter(id, 150);
}

function blockPerson(id) {
  blocked.add(id);
  dmMsgs = dmMsgs.filter(m => m.peerId !== id);
  if (spotlightId === id) {
    const next = getInRadiusPeople()[0];
    spotlightId = next ? next.id : '';
  }
  if (activeDmId === id) {
    const nextDm = getDmThreads()[0];
    activeDmId = nextDm ? nextDm.id : '';
  }
  renderAll();
}

function handleLockedGroupInputClick() {
  if (activeTab === 'group' && !canSendPublicChat()) {
    notifyVipRequired('ارسال پیام در چت عمومی');
  }
}

function quickSend(ch) {
  if (activeTab === 'group' && !canSendPublicChat()) {
    notifyVipRequired('ارسال پیام در چت عمومی');
    return;
  }
  document.getElementById('inp').value = ch;
  sendMsg();
}

function sendMsg() {
  if (activeTab === 'group' && !canSendPublicChat()) {
    notifyVipRequired('ارسال پیام در چت عمومی');
    return;
  }

  const now = Date.now();
  if (now - lastSentAt < 350) return;
  const inp = document.getElementById('inp');
  const txt = cleanText(inp.value);
  if (!txt) return;
  lastSentAt = now;

  if (activeTab === 'group') {
    if (groupMsgs.length >= 60) groupMsgs.shift();
    groupMsgs.push({ who: myMask, g: myGender, mine: true, text: txt });
    inp.value = '';
    renderChat();
    return;
  }

  const peer = getDmThreads().find(x => x.id === activeDmId);
  if (!peer) return;
  if (dmMsgs.length >= 80) dmMsgs.shift();
  dmMsgs.push({ peerId: peer.id, who: myMask, g: myGender, mine: true, text: txt });
  inp.value = '';
  renderDmVSlide();
  renderChat();
}


function getStatusDotClass(state) {
  if (state === 'accepted') return '';
  if (state === 'in' && acceptRequests) return 'req';
  if (state === 'out') return 'wait';
  return 'idle';
}

function buildCardNode(p, cycleIdx) {
  const gClass = p.gender === 'm' ? 'male' : 'female';
  const gIcon = p.gender === 'm' ? '♂️' : '♀️';
  const dotCls = getStatusDotClass(p.state);
  const refPt = getDistanceReferencePoint();
  const arrow = getDirectionArrow(refPt, p);
  let midBtn = '';
  if (p.state === 'none') {
    midBtn = `<button class="mini-act" onclick="oneTapCard('${p.id}')">🔒</button>`;
  } else if (p.state === 'out') {
    midBtn = `<button class="mini-act" disabled>⏳</button>`;
  } else if (p.state === 'in' && acceptRequests) {
    midBtn = `<button class="mini-act ok" onclick="decideDm('${p.id}',true)">✓</button><button class="mini-act no" onclick="decideDm('${p.id}',false)">✕</button>`;
  } else if (p.state === 'accepted') {
    midBtn = `<button class="mini-act ok" onclick="selectDmThread('${p.id}')">💬</button>`;
  } else {
    midBtn = `<button class="mini-act" onclick="oneTapCard('${p.id}')">🔒</button>`;
  }

  const card = document.createElement('div');
  card.className = `chic-card ${gClass} ${p.id === spotlightId ? 'spotlight' : ''}`;
  card.dataset.id = p.id;
  card.dataset.cycle = String(cycleIdx);
  card.innerHTML = `
    <span class="status-dot ${dotCls}"></span>
    <div class="chic-ring" title="مشاهده پروفایل">${p.mask}<span class="g-tag">${gIcon}</span></div>
    <div class="slide-name" onclick="openPeerProfile('${p.id}')">${p.name}</div>
    <div class="dist-tag">${fmtDist(p.d)}<span class="dir-arrow">${arrow}</span> • ${getCityNameById(p.homeCityId)}</div>
    <div class="chic-row">
      <button class="mini-act" onclick="openPeerProfile('${p.id}')" title="پروفایل">👤</button>
      ${midBtn}
    </div>
  `;
  card.querySelector('.chic-ring').onclick = () => {
    liftPersonOnMap(p.id, true, true, 150, card);
    openPeerProfile(p.id);
  };
  return card;
}

function renderSlides() {
  const track = document.getElementById('slideTrack');
  const frag = document.createDocumentFragment();

  const inRadius = getInRadiusPeople();
  const inCount = getIncomingRequests().length;
  const badge = document.getElementById('reqBadge');
  badge.style.display = inCount > 0 ? 'grid' : 'none';
  badge.textContent = String(inCount);

  const cycles = inRadius.length > 1 ? [0, 1, 2, 3, 4] : [CENTER_CYCLE];
  cycles.forEach(c => {
    inRadius.forEach(p => {
      frag.appendChild(buildCardNode(p, c));
    });
  });
  track.replaceChildren(frag);

  updateSlideButtons();
  if (spotlightId) {
    const middleMatch = track.querySelector(`.chic-card[data-cycle="${CENTER_CYCLE}"][data-id="${spotlightId}"]`);
    requestAnimationFrame(() => lockSpotlightInCenter(spotlightId, 0, middleMatch));
  }
}

function renderDmVSlide() {
  const vSlide = document.getElementById('dmVSlide');
  const threads = getDmThreads();
  if (threads.length && !threads.some(x => x.id === activeDmId)) {
    activeDmId = threads[0].id;
  }
  const frag = document.createDocumentFragment();
  threads.forEach(p => {
    const gCls = p.gender === 'm' ? 'male' : 'female';
    const b = document.createElement('button');
    b.className = `dm-v-card ${gCls} ${activeDmId === p.id ? 'active' : ''}`;
    b.innerHTML = `
      <span class="dm-v-pulse"></span>
      <span class="dm-v-ico">${p.mask}</span>
      <span class="dm-v-name">${p.name}</span>
    `;
    b.onclick = () => selectDmThread(p.id, b);
    frag.appendChild(b);
  });
  vSlide.replaceChildren(frag);
}

function renderChat() {
  const box = document.getElementById('msgsBox');
  const inp = document.getElementById('inp');
  const sendBtn = document.getElementById('sendBtn');
  const pubModeTag = document.getElementById('pubModeTag');
  const quickBtns = document.querySelectorAll('#quickRow .q-btn');
  const frag = document.createDocumentFragment();

  if (activeTab === 'group') {
    const canSend = canSendPublicChat();
    pubModeTag.style.display = 'inline-flex';
    pubModeTag.classList.toggle('vip', canSend);
    pubModeTag.textContent = canSend ? '🔓 چت عمومی آزاد (👑)' : '👁️ نمایش عمومی • ارتقا در بات 👑';

    inp.disabled = !canSend;
    inp.readOnly = !canSend;
    inp.classList.toggle('locked-inp', !canSend);
    inp.placeholder = canSend ? '💬 پیام در گروه شعاع...' : '👑 ارسال پیام عمومی ویژه حساب ویژه است';
    if (!canSend) inp.value = '';

    sendBtn.classList.toggle('locked-send', !canSend);
    quickBtns.forEach(b => {
      b.disabled = false;
      b.classList.toggle('locked-act', !canSend);
    });

    groupMsgs.forEach(m => {
      const gIcon = m.g === 'm' ? '♂️' : '♀️';
      const d = document.createElement('div');
      d.className = `msg ${m.mine ? 'me' : ''}`;
      d.textContent = `${m.who} ${gIcon} ${m.text}`;
      frag.appendChild(d);
    });
    if (!canSend) {
      const notice = document.createElement('div');
      notice.className = 'msg sys';
      notice.textContent = '👁️ در حساب عادی فقط نمایش پیام عمومی فعال است؛ برای ارسال پیام در بات حساب ویژه بگیرید';
      frag.appendChild(notice);
    }
    box.replaceChildren(frag);
    box.scrollTop = box.scrollHeight;
    return;
  }

  pubModeTag.style.display = 'none';
  const peer = getDmThreads().find(x => x.id === activeDmId);
  const canChat = Boolean(peer);
  inp.disabled = !canChat;
  inp.readOnly = false;
  inp.classList.toggle('locked-inp', !canChat);
  inp.placeholder = peer ? `💬 پیام به ${peer.name}...` : '🔒 ابتدا درخواست را تایید کنید';
  sendBtn.classList.remove('locked-send');

  quickBtns.forEach(b => {
    b.disabled = !canChat;
    b.classList.toggle('locked-act', !canChat);
  });

  if (!peer) {
    const d = document.createElement('div');
    d.className = 'msg sys';
    d.textContent = '🔒 ارتباط مستقیم پس از تایید درخواست در پیوی فعال می‌شود';
    frag.appendChild(d);
  } else {
    dmMsgs.filter(m => m.peerId === peer.id).forEach(m => {
      const gIcon = m.g === 'm' ? '♂️' : '♀️';
      const d = document.createElement('div');
      d.className = `msg ${m.mine ? 'me' : ''}`;
      d.textContent = `${m.who} ${gIcon} ${m.text}`;
      frag.appendChild(d);
    });
  }
  box.replaceChildren(frag);
  box.scrollTop = box.scrollHeight;
}

function renderAll() {
  renderAppProfileUI();
  renderFilterToggleUI();
  updateZoomTopIndicator();
  renderMap();
  renderSlides();
  renderReqSheet();
  renderDmVSlide();
  renderChat();
  renderPeerProfileSheet();
  renderMapPersonModal();
}
