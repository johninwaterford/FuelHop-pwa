// ── RouteHop ──────────────────────────────────────────────────────────────────
// Handles all RouteHop UI and logic: expand/collapse, paywall, route search,
// saved routes, and Stripe payment flow.

const RouteHop = (() => {

  // ── State ──────────────────────────────────────────────────────────────────
  const STORAGE_KEY_EMAIL     = 'routehop_email';
  const STORAGE_KEY_PAID      = 'routehop_paid';
  const STORAGE_KEY_LAST      = 'routehop_last_route';
  const STORAGE_KEY_SAVED     = 'routehop_saved_routes';
  const MAX_SAVED_ROUTES      = 3;
  const MAX_ROUTE_NAME_LENGTH = 16;

  let isPaid       = false;
  let userEmail    = null;
  let savedRoutes  = [];
  let lastResults  = null;

  // ── DOM refs ───────────────────────────────────────────────────────────────
  const $ = id => document.getElementById(id);

  // ── Init ───────────────────────────────────────────────────────────────────
  function init() {
    loadState();
    render();
    bindEvents();
    checkReturnFromStripe();
  }

  // ── Load persisted state ───────────────────────────────────────────────────
  function loadState() {
    try {
      const storage = typeof chrome !== 'undefined' && chrome.storage
        ? null // chrome.storage is async, handled separately
        : localStorage;

      if (storage) {
        userEmail   = storage.getItem(STORAGE_KEY_EMAIL) || null;
        isPaid      = storage.getItem(STORAGE_KEY_PAID) === 'true';
        savedRoutes = JSON.parse(storage.getItem(STORAGE_KEY_SAVED) || '[]');
      }
    } catch(e) {}

    // Load from chrome.storage if available
    if (typeof chrome !== 'undefined' && chrome.storage) {
      chrome.storage.local.get([STORAGE_KEY_EMAIL, STORAGE_KEY_PAID, STORAGE_KEY_SAVED], res => {
        userEmail   = res[STORAGE_KEY_EMAIL] || null;
        isPaid      = res[STORAGE_KEY_PAID] === true;
        savedRoutes = res[STORAGE_KEY_SAVED] || [];
      });
    }
  }

  function saveState() {
    try {
      const storage = typeof chrome !== 'undefined' && chrome.storage ? null : localStorage;
      if (storage) {
        if (userEmail) storage.setItem(STORAGE_KEY_EMAIL, userEmail);
        storage.setItem(STORAGE_KEY_PAID, isPaid ? 'true' : 'false');
        storage.setItem(STORAGE_KEY_SAVED, JSON.stringify(savedRoutes));
      }
      if (typeof chrome !== 'undefined' && chrome.storage) {
        const data = {};
        data[STORAGE_KEY_PAID]  = isPaid;
        data[STORAGE_KEY_SAVED] = savedRoutes;
        if (userEmail) data[STORAGE_KEY_EMAIL] = userEmail;
        chrome.storage.local.set(data);
      }
    } catch(e) {}
  }

  function saveLastRoute(start, via, destination) {
    try {
      const route = { start, via, destination };
      localStorage.setItem(STORAGE_KEY_LAST, JSON.stringify(route));
    } catch(e) {}
  }

  function loadLastRoute() {
    try {
      return JSON.parse(localStorage.getItem(STORAGE_KEY_LAST) || 'null');
    } catch(e) { return null; }
  }

  // ── Render ─────────────────────────────────────────────────────────────────
  function render() {
    // Insert RouteHop HTML into page
    const container = document.createElement('div');
    container.innerHTML = getHTML();
    document.querySelector('.app').appendChild(container.firstElementChild);

    // Restore last route
    const last = loadLastRoute();
    if (last) {
      $('rh-start').value       = last.start || '';
      $('rh-via').value         = last.via || '';
      $('rh-destination').value = last.destination || '';
    }

    updateSavedRoutesList();
  }

  // ── HTML template ──────────────────────────────────────────────────────────
  function getHTML() {
    return `
    <div class="rh-wrapper" id="rh-wrapper">

      <!-- Collapsed button -->
      <div class="rh-collapsed" id="rh-collapsed">
        <div class="rh-map-bg">
          <div class="rh-drag-handle"></div>
          <button class="rh-main-btn" id="rh-toggle-btn" aria-label="Open RouteHop">
            <img src="routehop icon.svg" alt="" class="rh-btn-icon"/>
            RouteHop
          </button>
        </div>
      </div>

      <!-- Expanded panel -->
      <div class="rh-panel hidden" id="rh-panel">
        <div class="rh-map-bg">
          <div class="rh-drag-handle"></div>
          <button class="rh-close-btn" id="rh-close-btn" aria-label="Close RouteHop">✕</button>
          <button class="rh-main-btn" id="rh-panel-btn" aria-label="RouteHop">
            <img src="routehop icon.svg" alt="" class="rh-btn-icon"/>
            RouteHop
          </button>
        </div>

        <div class="rh-body">
          <p class="rh-intro">Enter your <strong>Start Point</strong> and <strong>Destination.</strong><br>
          RouteHop will give you the three cheapest stations on your exact route.</p>

          <!-- Inputs -->
          <div class="rh-input-wrap">
            <img src="Start point pin icon.svg" alt="" class="rh-input-icon"/>
            <input type="text" id="rh-start" class="rh-input" placeholder="Start Point" autocomplete="off"/>
          </div>

          <div class="rh-via-row">
            <img src="via icon.svg" alt="" class="rh-via-icon"/>
            <input type="text" id="rh-via" class="rh-via-input" placeholder="Via - Optional" autocomplete="off"/>
          </div>

          <div class="rh-input-wrap">
            <img src="destination icon.svg" alt="" class="rh-input-icon"/>
            <input type="text" id="rh-destination" class="rh-input" placeholder="Destination" autocomplete="off"/>
          </div>

          <!-- Buttons row -->
          <div class="rh-btn-row">
            <button class="rh-saved-btn" id="rh-saved-btn">
              <img src="Heart icon.svg" alt="" class="rh-heart-icon"/>
              My Saved Routes
            </button>
            <button class="rh-go-btn" id="rh-go-btn">GO!</button>
          </div>

          <!-- Saved routes list (hidden by default) -->
          <div class="rh-saved-list hidden" id="rh-saved-list"></div>

          <!-- Paywall -->
          <div class="rh-paywall hidden" id="rh-paywall">
            <p class="rh-paywall-title">RouteHop requires a one-off payment of <strong>£3.</strong></p>
            <p class="rh-paywall-sub"><em>One search could more than pay for itself in fuel savings!</em></p>
            <div class="rh-paywall-btns">
              <button class="rh-cancel-btn" id="rh-cancel-btn">Cancel</button>
              <button class="rh-unlock-btn" id="rh-unlock-btn">Unlock RouteHop</button>
            </div>
          </div>

          <!-- Results -->
          <div class="rh-results hidden" id="rh-results"></div>

          <!-- Save route -->
          <div class="rh-save-row hidden" id="rh-save-row">
            <img src="Heart icon.svg" alt="" class="rh-heart-icon"/>
            <input type="text" id="rh-route-name" class="rh-route-name-input"
              placeholder="Name this route and save it?"
              maxlength="${MAX_ROUTE_NAME_LENGTH}" autocomplete="off"/>
            <button class="rh-save-btn" id="rh-save-btn" disabled>SAVE</button>
          </div>

        </div>
      </div>

    </div>`;
  }

  // ── Bind events ────────────────────────────────────────────────────────────
  function bindEvents() {
    // Toggle expand/collapse
    $('rh-toggle-btn').addEventListener('click', expand);
    $('rh-panel-btn').addEventListener('click', collapse);
    $('rh-close-btn').addEventListener('click', collapse);

    // GO button
    $('rh-go-btn').addEventListener('click', handleGo);

    // Paywall
    $('rh-cancel-btn').addEventListener('click', () => {
      $('rh-paywall').classList.add('hidden');
    });
    $('rh-unlock-btn').addEventListener('click', handleUnlock);

    // Saved routes toggle
    $('rh-saved-btn').addEventListener('click', toggleSavedRoutes);

    // Save route name input
    $('rh-route-name').addEventListener('input', e => {
      $('rh-save-btn').disabled = e.target.value.trim().length === 0;
    });
    $('rh-save-btn').addEventListener('click', handleSaveRoute);
  }

  // ── Expand / Collapse ──────────────────────────────────────────────────────
  function expand() {
    $('rh-collapsed').classList.add('hidden');
    $('rh-panel').classList.remove('hidden');
  }

  function collapse() {
    $('rh-panel').classList.add('hidden');
    $('rh-collapsed').classList.remove('hidden');
    $('rh-paywall').classList.add('hidden');
    $('rh-saved-list').classList.add('hidden');
  }

  // ── GO handler ─────────────────────────────────────────────────────────────
  function handleGo() {
    const start = $('rh-start').value.trim();
    const destination = $('rh-destination').value.trim();

    if (!start || !destination) {
      alert('Please enter a Start Point and Destination.');
      return;
    }

    if (!isPaid) {
      $('rh-paywall').classList.remove('hidden');
      return;
    }

    runSearch();
  }

  // ── Run route search ───────────────────────────────────────────────────────
  async function runSearch() {
    const start       = $('rh-start').value.trim();
    const via         = $('rh-via').value.trim();
    const destination = $('rh-destination').value.trim();

    saveLastRoute(start, via, destination);

    $('rh-results').classList.remove('hidden');
    $('rh-results').innerHTML = '<p class="rh-loading">Finding cheapest stations on your route…</p>';
    $('rh-save-row').classList.add('hidden');
    $('rh-paywall').classList.add('hidden');

    try {
      const res = await fetch('/api/route-search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ start, via, destination, email: userEmail })
      });

      const data = await res.json();

      if (!res.ok) throw new Error(data.error || 'Search failed');

      lastResults = data.stations;
      renderResults(data.stations);

      // Show save row if under limit
      if (savedRoutes.length < MAX_SAVED_ROUTES) {
        $('rh-save-row').classList.remove('hidden');
        $('rh-route-name').value = '';
        $('rh-save-btn').disabled = true;
      }

    } catch(err) {
      $('rh-results').innerHTML = `<p class="rh-error">Sorry, something went wrong. Please try again.</p>`;
    }
  }

  // ── Render results ─────────────────────────────────────────────────────────
  function renderResults(stations) {
    if (!stations || stations.length === 0) {
      $('rh-results').innerHTML = '<p class="rh-error">No stations found on this route. Try a different route.</p>';
      return;
    }

    const html = stations.map((s, i) => `
      <div class="rh-station ${i === 0 ? 'rh-station--top' : ''}" 
           onclick="window.open('https://www.google.com/maps/search/?api=1&query=${s.lat},${s.lng}','_blank')">
        <div class="rh-station-left">
          <span class="rh-station-num">${i + 1}</span>
          <div>
            <p class="rh-station-name">${s.brand || s.name}</p>
            <p class="rh-station-addr">${s.address || ''}</p>
            <p class="rh-station-dist">${s.distance_from_start ? s.distance_from_start.toFixed(1) + ' km from Start Point' : ''}</p>
          </div>
        </div>
        <div class="rh-station-right">
          <button class="rh-heart" aria-label="Save station">♡</button>
          <div>
            <p class="rh-price rh-price--petrol">${s.petrol_price ? s.petrol_price.toFixed(1) + 'p' : '–'} <span class="rh-fuel-label">petrol</span></p>
            <p class="rh-price rh-price--diesel">${s.diesel_price ? s.diesel_price.toFixed(1) + 'p' : '–'} <span class="rh-fuel-label">diesel</span></p>
          </div>
        </div>
      </div>
    `).join('');

    $('rh-results').innerHTML = html;
  }

  // ── Unlock / Stripe ────────────────────────────────────────────────────────
  async function handleUnlock() {
    $('rh-unlock-btn').textContent = 'Loading…';
    $('rh-unlock-btn').disabled = true;

    try {
      const res = await fetch('/api/create-checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({})
      });

      const data = await res.json();
      if (data.url) {
        window.location.href = data.url;
      } else {
        throw new Error('No checkout URL');
      }
    } catch(err) {
      $('rh-unlock-btn').textContent = 'Unlock RouteHop';
      $('rh-unlock-btn').disabled = false;
      alert('Something went wrong. Please try again.');
    }
  }

  // ── Check return from Stripe ───────────────────────────────────────────────
  async function checkReturnFromStripe() {
    const params = new URLSearchParams(window.location.search);
    const status = params.get('routehop');

    if (status === 'success') {
      // Get session ID from URL if present
      const sessionId = params.get('session_id');

      if (sessionId) {
        try {
          const res = await fetch('/api/verify-payment', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ sessionId })
          });

          const data = await res.json();
          if (data.email) {
            userEmail = data.email;
            isPaid = true;
            saveState();
          }
        } catch(e) {}
      }

      // Clean URL
      window.history.replaceState({}, '', window.location.pathname);

      // Open RouteHop and run search if we have a last route
      expand();
      const last = loadLastRoute();
      if (last && last.start && last.destination) {
        $('rh-start').value       = last.start;
        $('rh-via').value         = last.via || '';
        $('rh-destination').value = last.destination;
        if (isPaid) runSearch();
      }
    }

    if (status === 'cancelled') {
      window.history.replaceState({}, '', window.location.pathname);
    }
  }

  // ── Saved routes ───────────────────────────────────────────────────────────
  function toggleSavedRoutes() {
    const list = $('rh-saved-list');
    list.classList.toggle('hidden');
    if (!list.classList.contains('hidden')) {
      updateSavedRoutesList();
    }
  }

  function updateSavedRoutesList() {
    const list = $('rh-saved-list');
    if (!list) return;

    if (savedRoutes.length === 0) {
      list.innerHTML = '<p class="rh-no-saved">No saved routes yet.</p>';
      return;
    }

    list.innerHTML = savedRoutes.map((route, i) => `
      <div class="rh-saved-item" data-index="${i}">
        <img src="routehop icon.svg" alt="" class="rh-saved-icon"/>
        <span class="rh-saved-name">${route.name}</span>
        <button class="rh-delete-btn" data-index="${i}" aria-label="Delete route">
          <img src="delete icon.svg" alt="Delete"/>
        </button>
      </div>
    `).join('');

    // Tap route → autofill and run
    list.querySelectorAll('.rh-saved-item').forEach(item => {
      item.addEventListener('click', e => {
        if (e.target.closest('.rh-delete-btn')) return;
        const idx = parseInt(item.dataset.index);
        loadSavedRoute(idx);
      });
    });

    // Delete route
    list.querySelectorAll('.rh-delete-btn').forEach(btn => {
      btn.addEventListener('click', e => {
        e.stopPropagation();
        const idx = parseInt(btn.dataset.index);
        deleteSavedRoute(idx);
      });
    });
  }

  function loadSavedRoute(index) {
    const route = savedRoutes[index];
    if (!route) return;

    $('rh-start').value       = route.start || '';
    $('rh-via').value         = route.via || '';
    $('rh-destination').value = route.destination || '';

    $('rh-saved-list').classList.add('hidden');

    if (isPaid) runSearch();
  }

  function handleSaveRoute() {
    const name = $('rh-route-name').value.trim();
    if (!name) return;

    const start       = $('rh-start').value.trim();
    const via         = $('rh-via').value.trim();
    const destination = $('rh-destination').value.trim();

    if (savedRoutes.length >= MAX_SAVED_ROUTES) {
      alert('You can only save up to 3 routes. Please delete one first.');
      return;
    }

    savedRoutes.push({ name, start, via, destination });
    saveState();
    updateSavedRoutesList();

    $('rh-save-row').classList.add('hidden');
    $('rh-route-name').value = '';
  }

  function deleteSavedRoute(index) {
    savedRoutes.splice(index, 1);
    saveState();
    updateSavedRoutesList();
  }

  // ── Public ─────────────────────────────────────────────────────────────────
  return { init };

})();

document.addEventListener('DOMContentLoaded', RouteHop.init);
