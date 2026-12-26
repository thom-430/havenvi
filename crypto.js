/**
 * Havenvi — Module Chiffrement & Verrouillage PIN
 * ================================================
 * Chiffrement AES-GCM via Web Crypto API (natif, pas de dépendance externe).
 * La clé est dérivée du PIN utilisateur via PBKDF2.
 *
 * INTÉGRATION dans index.html :
 *   1. Inclure ce script AVANT votre bloc <script> principal
 *   2. Remplacer les fonctions load() et save() par celles ci-dessous
 *   3. Appeler HavenviLock.init() au démarrage (voir section INIT)
 */

const HavenviCrypto = (() => {
  const STORAGE_KEY   = 'abri-v4';        // même clé qu'avant
  const SALT_KEY      = 'abri-salt';
  const IV_KEY        = 'abri-iv';
  const PIN_HASH_KEY  = 'abri-pin-hash';
  const PBKDF2_ITER   = 100000;

  // ── Utilitaires binaire ↔ base64 ────────────────────────────────────────
  const toB64  = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));
  const fromB64 = b64 => Uint8Array.from(atob(b64), c => c.charCodeAt(0));

  // ── Dériver une clé AES-GCM à partir d'un PIN ───────────────────────────
  async function deriveKey(pin, salt) {
    const enc    = new TextEncoder();
    const raw    = await crypto.subtle.importKey('raw', enc.encode(pin), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt, iterations: PBKDF2_ITER, hash: 'SHA-256' },
      raw,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
  }

  // ── Chiffrer ─────────────────────────────────────────────────────────────
  async function encrypt(plaintext, pin) {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv   = crypto.getRandomValues(new Uint8Array(12));
    const key  = await deriveKey(pin, salt);
    const enc  = new TextEncoder();
    const ct   = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(plaintext));
    // Persister salt + iv pour déchiffrement ultérieur
    localStorage.setItem(SALT_KEY, toB64(salt));
    localStorage.setItem(IV_KEY,   toB64(iv));
    return toB64(ct);
  }

  // ── Déchiffrer ───────────────────────────────────────────────────────────
  async function decrypt(cipherB64, pin) {
    const salt = fromB64(localStorage.getItem(SALT_KEY) || '');
    const iv   = fromB64(localStorage.getItem(IV_KEY)   || '');
    const key  = await deriveKey(pin, salt);
    const ct   = fromB64(cipherB64);
    const buf  = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
    return new TextDecoder().decode(buf);
  }

  // ── Hacher le PIN pour vérification rapide (PBKDF2 + salt dédié) ────────
  async function hashPin(pin) {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const enc  = new TextEncoder();
    const raw  = await crypto.subtle.importKey('raw', enc.encode(pin), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits(
      { name: 'PBKDF2', salt, iterations: PBKDF2_ITER, hash: 'SHA-256' },
      raw, 256
    );
    return toB64(salt) + ':' + toB64(bits);
  }

  async function verifyPin(pin) {
    const stored = localStorage.getItem(PIN_HASH_KEY);
    if (!stored) return false;
    const [saltB64, hashB64] = stored.split(':');
    const salt = fromB64(saltB64);
    const enc  = new TextEncoder();
    const raw  = await crypto.subtle.importKey('raw', enc.encode(pin), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits(
      { name: 'PBKDF2', salt, iterations: PBKDF2_ITER, hash: 'SHA-256' },
      raw, 256
    );
    // Comparaison en temps constant
    const a = new Uint8Array(bits);
    const b = fromB64(hashB64);
    if (a.length !== b.length) return false;
    let diff = 0;
    for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
    return diff === 0;
  }

  // ── Cache de la clé dérivée pour éviter PBKDF2 à chaque save() ─────────
  let _cachedKey = null;
  let _cachedPin = null;

  async function getKey(pin) {
    if (_cachedKey && _cachedPin === pin) return _cachedKey;
    const salt = fromB64(localStorage.getItem(SALT_KEY) || '');
    _cachedKey = await deriveKey(pin, salt);
    _cachedPin = pin;
    return _cachedKey;
  }

  async function encryptFast(plaintext, pin) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const key = await getKey(pin);
    const enc = new TextEncoder();
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(plaintext));
    localStorage.setItem(IV_KEY, toB64(iv));
    return toB64(ct);
  }

  async function encryptFirst(plaintext, pin) {
    // Première fois : générer salt + dériver clé + chiffrer
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv   = crypto.getRandomValues(new Uint8Array(12));
    const key  = await deriveKey(pin, salt);
    _cachedKey = key; _cachedPin = pin;
    const enc  = new TextEncoder();
    const ct   = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(plaintext));
    localStorage.setItem(SALT_KEY, toB64(salt));
    localStorage.setItem(IV_KEY,   toB64(iv));
    return toB64(ct);
  }

  async function encryptSmart(plaintext, pin) {
    // Si salt existe déjà, utiliser la clé cachée (rapide)
    if (localStorage.getItem(SALT_KEY)) return encryptFast(plaintext, pin);
    return encryptFirst(plaintext, pin);
  }

  // Invalider le cache si le PIN change
  function clearKeyCache() { _cachedKey = null; _cachedPin = null; }

  return { encrypt: encryptSmart, decrypt, hashPin, verifyPin, clearKeyCache, PIN_HASH_KEY, STORAGE_KEY };
})();


// ════════════════════════════════════════════════════════════════════════════
// HavenviLock — Verrouillage par PIN + save/load chiffrés
// ════════════════════════════════════════════════════════════════════════════
const HavenviLock = (() => {
  let _pin        = null;   // PIN courant en mémoire (jamais persisté)
  let _locked     = true;
  let _onUnlock   = null;   // callback appelé après déverrou

  const AUTO_LOCK_MS  = 5 * 60 * 1000; // verrouillage auto après 5 min d'inactivité
  const MAX_ATTEMPTS  = 5;             // tentatives max avant blocage
  const BLOCK_MS      = 30 * 1000;     // blocage 30 secondes
  let _lockTimer      = null;
  let _failCount      = 0;
  let _blockedUntil   = 0;

  // ── Réinitialiser le timer d'inactivité ─────────────────────────────────
  function _resetTimer() {
    clearTimeout(_lockTimer);
    _lockTimer = setTimeout(() => lock(), AUTO_LOCK_MS);
  }
  ['touchstart', 'mousedown', 'keydown'].forEach(ev =>
    document.addEventListener(ev, _resetTimer, { passive: true })
  );

  // ── L'overlay PIN est dans le HTML — on l'affiche/cache simplement ──────
  function _injectUI() {
    var overlay = document.getElementById('hvn-pin-overlay');
    if (!overlay) return;
    overlay.style.display = 'flex';
    // Réinitialiser les dots à chaque affichage
    _entry = '';
    _updateDots();
    _setErr('');
    if (!overlay._wired) {
      overlay._wired = true;
      document.getElementById('hvn-pad').addEventListener('click', function(e) {
        var k = e.target.dataset.k;
        if (k !== undefined) _handleKey(k);
      });
      document.addEventListener('keydown', _physicalKey);
    }
  }

  let _entry = '';
  let _mode  = 'unlock'; // 'unlock' | 'setup' | 'setup-confirm'
  let _setupFirst = '';

  function _physicalKey(e) {
    const overlay = document.getElementById('hvn-pin-overlay');
    if (!overlay || overlay.style.display === 'none') return;
    if (/^[0-9]$/.test(e.key)) _handleKey(e.key);
    if (e.key === 'Backspace')   _handleKey('⌫');
  }

  function _handleKey(k) {
    if (k === '⌫') {
      _entry = _entry.slice(0, -1);
    } else if (_entry.length < 4) {
      _entry += k;
    }
    _updateDots();
    if (_entry.length === 4) _submit();
  }

  function _updateDots() {
    for (let i = 0; i < 4; i++) {
      document.getElementById(`hvn-d${i}`)?.classList.toggle('filled', i < _entry.length);
    }
  }

  function _setErr(msg) {
    const el = document.getElementById('hvn-err');
    if (el) { el.textContent = msg; }
  }

  async function _submit() {
    const pin = _entry;
    _entry = '';
    _updateDots();

    if (_mode === 'unlock') {
      // Vérifier si bloqué
      if (Date.now() < _blockedUntil) {
        var remaining = Math.ceil((_blockedUntil - Date.now()) / 1000);
        _setErr('Trop de tentatives. Attendez ' + remaining + 's.');
        navigator.vibrate && navigator.vibrate([200]);
        return;
      }
      const ok = await HavenviCrypto.verifyPin(pin);
      if (ok) {
        _failCount = 0;
        _blockedUntil = 0;
        _pin = pin;
        _locked = false;
        _setErr('');
        document.removeEventListener('keydown', _physicalKey);
        var _ov=document.getElementById('hvn-pin-overlay');if(_ov)_ov.style.display='none';
        _resetTimer();
        if (_onUnlock) _onUnlock();
      } else {
        _failCount++;
        navigator.vibrate && navigator.vibrate([80, 40, 80]);
        if (_failCount >= MAX_ATTEMPTS) {
          _blockedUntil = Date.now() + BLOCK_MS;
          _failCount = 0;
          _setErr('5 erreurs — bloqué 30 secondes.');
          // Countdown visuel
          var _countdown = setInterval(function(){
            var rem = Math.ceil((_blockedUntil - Date.now()) / 1000);
            if (rem <= 0) { clearInterval(_countdown); _setErr('Réessayez.'); }
            else { _setErr('Bloqué — ' + rem + 's restantes.'); }
          }, 1000);
        } else {
          var left = MAX_ATTEMPTS - _failCount;
          _setErr('Code incorrect. ' + left + ' essai' + (left > 1 ? 's' : '') + ' restant' + (left > 1 ? 's' : '') + '.');
        }
      }

    } else if (_mode === 'setup') {
      _setupFirst = pin;
      _mode = 'setup-confirm';
      const title = document.getElementById('hvn-pin-title');
      const sub   = document.getElementById('hvn-pin-sub');
      if (title) title.textContent = 'Confirmer le PIN';
      if (sub)   sub.textContent   = 'Saisissez à nouveau';
      _setErr('');

    } else if (_mode === 'setup-confirm') {
      if (pin === _setupFirst) {
        const h = await HavenviCrypto.hashPin(pin);
        localStorage.setItem(HavenviCrypto.PIN_HASH_KEY, h);
        // Vider le salt pour forcer une nouvelle dérivation avec le nouveau PIN
        localStorage.removeItem('abri-salt');
        HavenviCrypto.clearKeyCache();
        _pin = pin;
        _locked = false;
        _mode = 'unlock';
        _setErr('');
        document.removeEventListener('keydown', _physicalKey);
        var _ov=document.getElementById('hvn-pin-overlay');if(_ov)_ov.style.display='none';
        // Bouton oublié toujours caché
        _resetTimer();
        // Appeler onUnlock seulement si c'est la création initiale (premier lancement ou reset)
        // Pour un changement de PIN, _locked était false donc on ne rappelle pas
        if (_onUnlock) _onUnlock();
        if (typeof showToast === 'function') showToast('🔑 Code PIN enregistré');
      } else {
        _mode = 'setup';
        _setupFirst = '';
        const title = document.getElementById('hvn-pin-title');
        const sub   = document.getElementById('hvn-pin-sub');
        if (title) title.textContent = 'Créer un code PIN';
        if (sub)   sub.textContent   = 'Les codes ne correspondent pas';
        _setErr('Recommencez.');
        navigator.vibrate?.([80, 40, 80]);
      }
    }
  }

  // ── API publique ─────────────────────────────────────────────────────────
  function lock() {
    if (_locked) return;
    _locked = true;
    _pin = null;
    _entry = '';
    _mode = 'unlock';
    _injectUI();
  }

  function init(onUnlock) {
    _onUnlock = onUnlock;
    localStorage.removeItem('abri-draft');
    const pinSet = !!localStorage.getItem(HavenviCrypto.PIN_HASH_KEY);
    if (!pinSet) {
      // Aucun code PIN enregistré : demander à l'utilisateur d'en créer un
      // (plus de code par défaut codé en dur — c'était une faille de sécurité)
      _mode = 'setup';
      _setupFirst = '';
    }
    _injectUI();
    if (!pinSet) {
      const title = document.getElementById('hvn-pin-title');
      const sub   = document.getElementById('hvn-pin-sub');
      if (title) title.textContent = 'Créer un code PIN';
      if (sub)   sub.textContent   = 'Choisissez un code à 4 chiffres';
    }
    // Cacher définitivement le bouton "Code oublié"
    var _fg = document.getElementById('hvn-forgot');
    if (_fg) _fg.style.display = 'none';
  }

  function promptReset() {
    // Réinitialisation désactivée (usage personnel)
  }

  function doReset() {
    // Réinitialisation désactivée (usage personnel)
  }

  function changePin() {
    // Changement de PIN désactivé (usage personnel)
  }

  return { init, lock, promptReset, doReset, changePin, getPin: () => _pin };
})();


