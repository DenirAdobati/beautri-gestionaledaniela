// app.js - Logica applicativa del gestionale Beautri Tricologia

// Cattura errori di runtime globali per i log di debug in console (evitando alert pop-up all'utente)
window.addEventListener('error', function(e) {
  console.error("Errore di Sistema:", e.error || e.message);
});
window.addEventListener('unhandledrejection', function(e) {
  console.error("Errore di Promise non gestito (Rejection):", e.reason || e);
});

(function() {
  // ── STATO GLOBALE DELL'APPLICAZIONE ──
  let db = null;
  let storage = null;
  let auth = null;
  let firebaseActive = false;
  let firebaseInitError = null;
  let firebaseActiveConfig = null;

  // Dati di default
  const DEFAULT_MENU = "https://menu.beautri.it/#percorsi";
  const DEFAULT_HOURS = "Lunedì: Chiuso\nMartedì: 13:30 - 21:00\nMercoledì: 13:30 - 21:00\nGiovedì: 09:00 - 12:00 / 14:00 - 18:45\nVenerdì: 09:00 - 12:00 / 14:00 - 19:30\nSabato: 08:00 - 17:30\nDomenica: Chiuso";

  // Mantenimento, listino 2027 (12 sedute). Unica quota = 1 seduta in omaggio.
  // Il risparmio NON si compila da solo (scelta del titolare, 18/12/2026): il campo resta vuoto
  // e nel report del cliente la scritta "Risparmi ben" non compare, a meno che venga scritto a mano.
  const MAINTENANCE_DEFAULTS = {
    base: {
      lui: { unica: "Lui 737€", seduta: "Lui 67€", risparmio: "" },
      lei: { unica: "Lei 998€", seduta: "Lei 91€", risparmio: "" }
    },
    intermedio: {
      lui: { unica: "Lui 858€", seduta: "Lui 78€", risparmio: "" },
      lei: { unica: "Lei 1122€", seduta: "Lei 102€", risparmio: "" }
    },
    avanzato: {
      lui: { unica: "Lui 924€", seduta: "Lui 84€", risparmio: "" },
      lei: { unica: "Lei 1265€", seduta: "Lei 115€", risparmio: "" }
    }
  };

  // Prezzi a seduta dei percorsi (listino 2027), usati per compilare da solo il "Costo cad."
  // nella Consulenza Iniziale. Laser e "Altro" restano a inserimento manuale.
  const TREATMENT_PRICES = {
    donna: { "IGENIZZARE/PURIFICARE": 73, "DETOSSINARE": 89, "NUTRIRE": 93, "LENIRE": 93 },
    uomo:  { "IGENIZZARE/PURIFICARE": 51, "DETOSSINARE": 61, "NUTRIRE": 71, "LENIRE": 71 }
  };

  const PRODUCT_PRICES = {
    "Lozione SOFT": 45,
    "Lozione ACTIVE": 49,
    "Lozione PRO": 49,
    "Shampoo Nutriente": 29,
    "Shampoo Caduta GOLD": 29,
    "Shampoo Caduta SILVER": 29,
    "Shampoo Caduta PLATINUM": 29,
    "Shampoo Purificante": 29,
    "Shampoo Equilibrante": 29,
    "Shampoo Forfora": 29,
    "Shampoo Delicato": 26,
    "Emulsione Lenitiva": 58,
    "Emulsione Avvolgente": 28,
    "Maschera Rigenerante": 37,
    "Maschera Nutriente": 37,
    "Conditioner Idratante": 29
  };

  // Prezzi in vigore prima del listino 2027: servono solo al report delle consulenze molto vecchie
  // salvate senza prezzo, che devono continuare a mostrare il prezzo di allora.
  const LEGACY_PRODUCT_PRICES = Object.assign({}, PRODUCT_PRICES, { "Lozione SOFT": 41, "Lozione ACTIVE": 45 });

  // Foto dei prodotti mostrate nel report del cliente (cartella foto-prodotti/, prese dal menu).
  // Se aggiungi un prodotto a PRODUCT_PRICES, aggiungi qui la sua foto; senza foto si vede il barattolino disegnato.
  const PRODUCT_IMAGES = {
    "lozione soft": "loz-soft", "lozione active": "loz-active", "lozione pro": "loz-pro",
    "shampoo nutriente": "sh-nutriente", "shampoo caduta gold": "sh-gold", "shampoo caduta silver": "sh-silver",
    "shampoo caduta platinum": "sh-platinum", "shampoo purificante": "sh-purificante",
    "shampoo equilibrante": "sh-equilibrante", "shampoo forfora": "sh-forfora", "shampoo delicato": "sh-delicato",
    "emulsione lenitiva": "emu-lenitiva", "emulsione avvolgente": "emu-avvolgente",
    "maschera rigenerante": "lun-rigenerante", "maschera nutriente": "lun-nutriente",
    "conditioner idratante": "lun-conditioner"
  };

  // Prodotti caricati in memoria (Daniela)
  let recommendedProducts = [];

  // File PDF selezionato per il caricamento & stato modifica
  let selectedPdfFile = null;
  let existingPdfUrl = null;
  let editingConsultationId = null;
  // true quando Daniela ha scritto a mano la scadenza dell'offerta: da lì in poi non si ricalcola da sola
  let expiryManual = false;

  // Rende innocuo un testo prima di inserirlo nell'HTML (i nomi arrivano anche dal questionario pubblico)
  function escHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  // Inizializzazione Firebase
  function initFirebase() {
    try {
      // Pulisci vecchie chiavi obsolete salvate in localStorage per prevenire conflitti
      localStorage.removeItem('beautri_firebase_config');

      const isClientPage = document.getElementById('display-client-name') !== null;
      let config = window.FIREBASE_CONFIG_LOCAL;

      if (!isClientPage) {
        // Amministratore (Daniela): controlla se Firebase è abilitato
        const isFirebaseEnabled = localStorage.getItem('beautri_firebase_enabled') !== 'false';
        if (!isFirebaseEnabled) {
          console.log("Firebase disabilitato dall'utente. Avvio in modalità Offline.");
          return;
        }
      }

      if (config && config.apiKey) {
        firebaseActiveConfig = config;
        // Controlla se Firebase è già stato inizializzato
        if (!firebase.apps.length) {
          firebase.initializeApp(config);
        }
        db = firebase.firestore();
        if (typeof firebase.storage === 'function') {
          storage = firebase.storage();
          storage.setMaxUploadRetryTime(5000);
          storage.setMaxOperationRetryTime(5000);
        } else {
          console.warn("Firebase Storage SDK non caricato. La funzionalità di upload non sarà disponibile.");
        }
        auth = firebase.auth();
        
        firebaseActive = true;
        console.log("Firebase inizializzato correttamente.");
      } else {
        console.warn("Nessuna configurazione Firebase valida trovata. Utilizzo della modalità offline (localStorage).");
      }
    } catch (error) {
      console.error("Errore inizializzazione Firebase:", error);
      firebaseInitError = error;
    }
  }

  initFirebase();

  // Rileva in quale pagina ci troviamo
  const isAdminPage = document.getElementById('consultation-form') !== null;
  const isClientPage = document.getElementById('display-client-name') !== null;

  if (isAdminPage) {
    initAdminApp();
  } else if (isClientPage) {
    initClientApp();
  }

  // ── SEZIONE AMMINISTRATIVA (Daniela iPad) ──
  function initAdminApp() {
    console.log("Inizializzazione interfaccia amministratore Daniela...");

    // Selettori DOM
    const nav = document.getElementById('app-nav');
    const tabNuova = document.getElementById('tab-nuova');
    const tabStorico = document.getElementById('tab-storico');
    const tabSchedaInterna = document.getElementById('tab-scheda-interna');
    const tabNotifiche = document.getElementById('tab-notifiche');
    const notifBadge = document.getElementById('notif-badge');
    const notifSectionCountBadge = document.getElementById('notif-section-count-badge');
    const notificationsList = document.getElementById('notifications-list');
    let cachedHistoryItems = [];
    const pdfModal = document.getElementById('pdf-modal');
    const pdfModalIframe = document.getElementById('pdf-modal-iframe');
    const pdfModalClose = document.getElementById('pdf-modal-close');
    const appContent = document.getElementById('app-content');
    const loginView = document.getElementById('login-view');
    const loginForm = document.getElementById('login-form');
    const btnLogout = document.getElementById('btn-logout');

    const consultationType = document.getElementById('consultation-type');
    const typeBtnIniziale = document.getElementById('type-btn-iniziale');
    const typeBtnControllo = document.getElementById('type-btn-controllo');
    const typeBtnMantenimento = document.getElementById('type-btn-mantenimento');
    const conditionalSectionsWrapper = document.getElementById('conditional-sections-wrapper');
    const maintenanceSectionsWrapper = document.getElementById('maintenance-sections-wrapper');
    const productsSectionWrapper = document.getElementById('products-section-wrapper');
    const maintLevelSelect = document.getElementById('maint-level-select');
    const maintGenderSelect = document.getElementById('maint-gender-select');
    const maintPriceUnicaInput = document.getElementById('maint-price-unica-input');
    const maintPriceSedutaInput = document.getElementById('maint-price-seduta-input');
    const maintSavingsInput = document.getElementById('maint-savings-input');

    const form = document.getElementById('consultation-form');
    const successView = document.getElementById('success-view');
    const pdfDropzone = document.getElementById('pdf-dropzone');
    const pdfInput = document.getElementById('pdf-input');
    const fileInfo = document.getElementById('file-info');
    const fileNameLabel = document.getElementById('file-name-label');
    const fileRemove = document.getElementById('file-remove');
    
    const treatmentsContainer = document.getElementById('treatments-container');
    const addTreatmentBtn = document.getElementById('add-treatment');
    const estimatedTotalPrice = document.getElementById('estimated-total-price');
    const expiryDate = document.getElementById('expiry-date');
    const expiryDateContainer = document.getElementById('expiry-date-container');
    const productsContainer = document.getElementById('products-container');
    const addProductBtn = document.getElementById('add-product');
    const menuLink = document.getElementById('menu-link');
    const salonHours = document.getElementById('salon-hours');

    const generatedLinkDisplay = document.getElementById('generated-link-display');
    const btnCopyLink = document.getElementById('btn-copy-link');
    const btnWhatsappShare = document.getElementById('btn-whatsapp-share');
    const btnResetForm = document.getElementById('btn-reset-form');
    const btnResetFormMain = document.getElementById('btn-reset-form-main');
    const editConsultationBanner = document.getElementById('edit-consultation-banner');
    const editBannerClientName = document.getElementById('edit-banner-client-name');
    const btnCancelEditConsultation = document.getElementById('btn-cancel-edit-consultation');
    const btnSubmitConsultation = document.getElementById('btn-submit-consultation');

    const searchInput = document.getElementById('search-input');
    const clientsList = document.getElementById('clients-list');

    // Impostazioni Drawer
    const settingsTrigger = document.getElementById('settings-trigger');
    const settingsDrawer = document.getElementById('settings-drawer');
    const settingsOverlay = document.getElementById('settings-overlay');
    const settingsClose = document.getElementById('settings-close');
    const settingsForm = document.getElementById('settings-form');

    // Toast
    const toastOverlay = document.getElementById('toast-overlay');
    const toastIconLoader = document.getElementById('toast-icon-loader');
    const toastIconSuccess = document.getElementById('toast-icon-success');
    const toastIconError = document.getElementById('toast-icon-error');
    const toastTitle = document.getElementById('toast-title');
    const toastDesc = document.getElementById('toast-desc');

    // 1. Gestione Autenticazione: accesso con email e password (Firebase Auth)
    const versionStatus = document.getElementById('app-version-status');
    const loginError = document.getElementById('login-error');
    const loginSubmitBtn = loginForm ? loginForm.querySelector('button[type="submit"]') : null;

    function showAdminApp() {
      loginView.style.display = "none";
      appContent.style.display = "block";
      nav.style.display = "flex";
      if (btnLogout) btnLogout.style.display = firebaseActive ? "flex" : "none";
    }

    function showLoginScreen() {
      appContent.style.display = "none";
      nav.style.display = "none";
      if (btnLogout) btnLogout.style.display = "none";
      loginView.style.display = "flex";
    }

    loadDefaultValues();

    if (firebaseActive) {
      // Finché Firebase non dice chi è collegato, non mostrare né il gestionale né il login
      appContent.style.display = "none";
      nav.style.display = "none";
      loginView.style.display = "none";
      if (btnLogout) btnLogout.style.display = "none";

      auth.onAuthStateChanged(user => {
        if (user && !user.isAnonymous) {
          showAdminApp();
          if (versionStatus) {
            versionStatus.innerHTML = `Gestione Tricologia v1.0.0<br><span style="color: var(--gold); font-weight: 600;">Connesso a Firebase: ${firebase.app().options.projectId}</span>`;
          }
          loadClientsHistory();
        } else {
          // Una vecchia sessione anonima non vale come accesso: va chiusa
          if (user && user.isAnonymous) {
            auth.signOut().catch(err => console.warn("Chiusura sessione anonima fallita:", err));
          }
          clientsList.innerHTML = '';
          showLoginScreen();
        }
      });

      if (loginForm) {
        loginForm.onsubmit = async function(e) {
          e.preventDefault();
          const email = document.getElementById('login-email').value.trim();
          const password = document.getElementById('login-password').value;
          if (loginError) loginError.style.display = "none";
          if (loginSubmitBtn) loginSubmitBtn.disabled = true;
          try {
            await auth.signInWithEmailAndPassword(email, password);
            document.getElementById('login-password').value = "";
          } catch (error) {
            console.error("Accesso fallito:", error);
            let msg = "Email o password non corretti.";
            if (error.code === 'auth/too-many-requests') msg = "Troppi tentativi. Aspetta qualche minuto e riprova.";
            if (error.code === 'auth/network-request-failed') msg = "Nessuna connessione a internet. Riprova.";
            if (loginError) {
              loginError.textContent = msg;
              loginError.style.display = "block";
            }
          } finally {
            if (loginSubmitBtn) loginSubmitBtn.disabled = false;
          }
        };
      }

      if (btnLogout) {
        btnLogout.onclick = () => {
          if (confirm("Vuoi uscire dal gestionale?")) auth.signOut();
        };
      }
    } else {
      // Modalità Offline (senza auth): solo dati salvati su questo dispositivo
      showAdminApp();
      if (versionStatus) {
        versionStatus.innerHTML = `Gestione Tricologia v1.0.0<br><span style="color: var(--red); font-weight: 600;">Modalità Offline</span>`;
      }
      
      // Aggiungi un indicatore visuale dell'offline
      const logoEl = document.querySelector('.logo');
      if (logoEl && !document.getElementById('offline-badge')) {
        const badge = document.createElement('span');
        badge.id = 'offline-badge';
        badge.textContent = 'OFFLINE';
        badge.style.fontSize = '10px';
        badge.style.background = 'var(--red)';
        badge.style.color = '#fff';
        badge.style.padding = '2px 6px';
        badge.style.borderRadius = '4px';
        badge.style.marginLeft = '8px';
        badge.style.verticalAlign = 'middle';
        logoEl.appendChild(badge);
      }
      loadClientsHistory();
    }

    // Carica valori di default nel form
    function loadDefaultValues() {
      if (menuLink) menuLink.value = DEFAULT_MENU;
      if (salonHours) salonHours.value = DEFAULT_HOURS;
      
      // Scadenza dell'offerta già compilata (vedi applyAutoExpiry qui sotto)
      expiryManual = false;
      applyAutoExpiry();
    }

    // Scadenza automatica dell'offerta (deciso dal titolare il 19/12/2026):
    // consulenza iniziale = oggi + 3 giorni, mantenimento = oggi + 10 giorni.
    // Si compila all'apertura del modulo, si aggiorna al cambio di tipo e si ricalcola
    // quando Daniela genera il link (i giorni partono da quel momento).
    // Non tocca mai una data scritta a mano né una consulenza già salvata che si sta modificando.
    function applyAutoExpiry() {
      if (!expiryDate || editingConsultationId || expiryManual) return;
      const days = { iniziale: 3, mantenimento: 10 }[consultationType ? consultationType.value : 'iniziale'];
      if (!days) return; // consulenza di controllo: nessuna offerta
      const d = new Date();
      d.setDate(d.getDate() + days);
      expiryDate.value = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }
    if (expiryDate) {
      expiryDate.addEventListener('input', () => { expiryManual = true; });
      expiryDate.addEventListener('change', () => { expiryManual = true; });
    }

    // 2. Navigazione Tab
    document.querySelectorAll('.tab-btn').forEach(btn => {
      btn.addEventListener('click', function() {
        document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
        this.classList.add('active');

        const tabId = this.getAttribute('data-tab');
        tabNuova.classList.remove('active');
        tabStorico.classList.remove('active');
        if (tabSchedaInterna) tabSchedaInterna.classList.remove('active');
        if (tabNotifiche) tabNotifiche.classList.remove('active');

        if (tabId === 'tab-nuova') {
          tabNuova.classList.add('active');
        } else if (tabId === 'tab-scheda-interna') {
          if (tabSchedaInterna) tabSchedaInterna.classList.add('active');
          initQuestionnaire();
        } else if (tabId === 'tab-storico') {
          tabStorico.classList.add('active');
          loadClientsHistory(); // Ricarica lo storico ogni volta che si cambia tab
        } else if (tabId === 'tab-notifiche') {
          if (tabNotifiche) tabNotifiche.classList.add('active');
          loadClientsHistory(); // Aggiorna anche le notifiche
        }
      });
    });

    // 3. Gestione Trattamenti/Sedute Dinamici
    // Scelta Donna / Uomo per il percorso: decide i prezzi a seduta proposti
    const treatmentGenderInput = document.getElementById('treatment-gender');
    const treatmentGenderBtns = document.querySelectorAll('.treat-gender-btn');

    function getTreatmentPrice(treatName) {
      const gender = treatmentGenderInput ? treatmentGenderInput.value : "";
      const list = TREATMENT_PRICES[gender];
      return (list && list[treatName] !== undefined) ? list[treatName] : null;
    }

    // Imposta la scelta. Con updatePrices = true aggiorna il costo delle righe già presenti
    // (solo per i tipi di seduta a listino); con false lascia i prezzi così come sono
    // (serve quando si riapre una consulenza già salvata).
    function setTreatmentGender(gender, updatePrices) {
      if (!treatmentGenderInput) return;
      treatmentGenderInput.value = gender || "";
      treatmentGenderBtns.forEach(btn => {
        btn.classList.toggle('active', btn.dataset.gender === treatmentGenderInput.value);
      });
      if (updatePrices) {
        treatmentsContainer.querySelectorAll('.treatment-row').forEach(row => {
          const select = row.querySelector('.treat-type-select');
          const priceInput = row.querySelector('.treat-price-input');
          const price = getTreatmentPrice(select ? select.value : "");
          if (price !== null && priceInput) priceInput.value = price;
        });
        recalculateEstimatedTotal();
      }
    }

    treatmentGenderBtns.forEach(btn => {
      btn.addEventListener('click', () => setTreatmentGender(btn.dataset.gender, true));
    });

    function addTreatmentRow(data = {}) {
      const treatId = 'treat_' + Date.now() + Math.random().toString(36).substring(2, 5);
      const row = document.createElement('div');
      row.className = 'treatment-row';
      row.id = treatId;

      row.innerHTML = `
        <div class="form-group">
          <label>Tipo di Seduta</label>
          <select class="treat-type-select">
            <option value="" disabled ${!data.name ? 'selected' : ''}>Seleziona...</option>
            <option value="IGENIZZARE/PURIFICARE">IGENIZZARE/PURIFICARE</option>
            <option value="LENIRE">LENIRE</option>
            <option value="DETOSSINARE">DETOSSINARE</option>
            <option value="NUTRIRE">NUTRIRE</option>
            <option value="LASER A FOTOBIOSTIMOLAZIONE">LASER A FOTOBIOSTIMOLAZIONE</option>
            <option value="Altro / Personalizzato">Altro / Personalizzato...</option>
          </select>
          <input type="text" class="custom-treat-input" placeholder="Specifica..." style="display: none; margin-top: 5px;">
        </div>
        <div class="form-group">
          <label>N. Sedute</label>
          <input type="number" min="1" value="${data.sessionsCount || 1}" class="treat-qty-input">
        </div>
        <div class="form-group">
          <label>Costo Cad. (€)</label>
          <input type="number" min="0" step="0.01" value="${data.pricePerSession !== undefined ? data.pricePerSession : ''}" placeholder="Costo cad." class="treat-price-input">
        </div>
        <button type="button" class="remove-prod-btn remove-treat-btn" title="Rimuovi seduta">&times;</button>
      `;

      const select = row.querySelector('.treat-type-select');
      const customInput = row.querySelector('.custom-treat-input');
      const qtyInput = row.querySelector('.treat-qty-input');
      const priceInput = row.querySelector('.treat-price-input');
      const removeBtn = row.querySelector('.remove-treat-btn');

      // Se ci sono dati pre-caricati
      if (data.name) {
        const optionExists = Array.from(select.options).some(opt => opt.value === data.name);
        if (optionExists) {
          select.value = data.name;
        } else {
          select.value = "Altro / Personalizzato";
          customInput.value = data.name;
          customInput.style.display = "block";
        }
      }

      // Mostra/nascondi custom input
      select.addEventListener('change', function() {
        if (this.value === 'Altro / Personalizzato') {
          customInput.style.display = 'block';
        } else {
          customInput.style.display = 'none';
        }
        // Prezzo a seduta da listino, in base a Donna / Uomo (resta modificabile a mano)
        // Per Laser e "Altro" non c'è un prezzo a listino: il campo si svuota e si scrive a mano.
        const listPrice = getTreatmentPrice(this.value);
        priceInput.value = (listPrice !== null) ? listPrice : '';
        recalculateEstimatedTotal();
      });

      // Calcola totale quando cambiano i valori
      qtyInput.addEventListener('input', recalculateEstimatedTotal);
      priceInput.addEventListener('input', recalculateEstimatedTotal);

      // Rimozione riga
      removeBtn.addEventListener('click', function() {
        row.remove();
        recalculateEstimatedTotal();
      });

      treatmentsContainer.appendChild(row);
      recalculateEstimatedTotal();
    }

    function recalculateEstimatedTotal() {
      let total = 0;
      const rows = treatmentsContainer.querySelectorAll('.treatment-row');
      rows.forEach(row => {
        const qty = parseInt(row.querySelector('.treat-qty-input').value) || 0;
        const price = parseFloat(row.querySelector('.treat-price-input').value) || 0;
        total += qty * price;
      });
      if (estimatedTotalPrice) {
        estimatedTotalPrice.textContent = `€ ${total.toFixed(2)}`;
      }
    }

    addTreatmentBtn.addEventListener('click', () => addTreatmentRow());
    
    // Inizializza con un trattamento vuoto
    addTreatmentRow();

    // 4. Gestione Dropzone Drag-and-Drop per PDF
    ['dragenter', 'dragover'].forEach(eventName => {
      pdfDropzone.addEventListener(eventName, (e) => {
        e.preventDefault();
        pdfDropzone.classList.add('dragover');
      }, false);
    });

    ['dragleave', 'drop'].forEach(eventName => {
      pdfDropzone.addEventListener(eventName, (e) => {
        e.preventDefault();
        pdfDropzone.classList.remove('dragover');
      }, false);
    });

    pdfDropzone.addEventListener('drop', (e) => {
      const dt = e.dataTransfer;
      const files = dt.files;
      if (files.length > 0 && files[0].type === "application/pdf") {
        pdfInput.files = files;
        handlePdfSelection(files[0]);
      } else {
        showToast("Errore File", "Puoi caricare esclusivamente file PDF.", "error", 2500);
      }
    });

    pdfInput.addEventListener('change', function() {
      if (this.files.length > 0) {
        handlePdfSelection(this.files[0]);
      }
    });

    fileRemove.addEventListener('click', function() {
      selectedPdfFile = null;
      existingPdfUrl = null;
      pdfInput.value = "";
      fileInfo.classList.remove('show');
      pdfDropzone.style.display = "flex";
    });

    function handlePdfSelection(file) {
      selectedPdfFile = file;
      fileNameLabel.textContent = file.name + ` (${(file.size / (1024 * 1024)).toFixed(2)} MB)`;
      fileInfo.classList.add('show');
      pdfDropzone.style.display = "none";
    }

    // 5. Gestione Prodotti Consigliati Dinamici
    function addProductRow(data = {}) {
      const prodId = 'prod_' + Date.now() + Math.random().toString(36).substring(2, 5);
      const productRow = document.createElement('div');
      productRow.className = 'product-row';
      productRow.id = prodId;

      productRow.innerHTML = `
        <div class="form-group">
          <label>Prodotto consigliato</label>
          <select class="prod-select">
            <option value="" disabled ${!data.name ? 'selected' : ''}>Seleziona prodotto...</option>
            <option value="Lozione SOFT">Lozione SOFT</option>
            <option value="Lozione ACTIVE">Lozione ACTIVE</option>
            <option value="Lozione PRO">Lozione PRO</option>
            <option value="Shampoo Nutriente">Shampoo Nutriente</option>
            <option value="Shampoo Caduta GOLD">Shampoo Caduta GOLD</option>
            <option value="Shampoo Caduta SILVER">Shampoo Caduta SILVER</option>
            <option value="Shampoo Caduta PLATINUM">Shampoo Caduta PLATINUM</option>
            <option value="Shampoo Purificante">Shampoo Purificante</option>
            <option value="Shampoo Equilibrante">Shampoo Equilibrante</option>
            <option value="Shampoo Forfora">Shampoo Forfora</option>
            <option value="Shampoo Delicato">Shampoo Delicato</option>
            <option value="Emulsione Lenitiva">Emulsione Lenitiva</option>
            <option value="Emulsione Avvolgente">Emulsione Avvolgente</option>
            <option value="Maschera Rigenerante">Maschera Rigenerante</option>
            <option value="Maschera Nutriente">Maschera Nutriente</option>
            <option value="Conditioner Idratante">Conditioner Idratante</option>
            <option value="Altro / Personalizzato">Altro / Personalizzato...</option>
          </select>
          <input type="text" class="custom-prod-input" placeholder="Specifica prodotto..." style="display: none; margin-top: 5px;">
        </div>
        <div class="form-group">
          <label>Quantità</label>
          <input type="number" min="1" value="${data.qty || 1}" class="prod-qty-input">
        </div>
        <div class="form-group">
          <label>Prezzo Totale</label>
          <div class="prod-price-display" style="height: 44px; display: flex; align-items: center; background: var(--bg); border: 1.5px solid var(--border); border-radius: var(--radius-sm); padding: 0 10px; font-weight: 600; color: var(--dark); box-sizing: border-box; font-size: 14px; user-select: none;">
            € 0,00
          </div>
          <input type="number" min="0" step="0.5" class="custom-prod-price-input" placeholder="Prezzo Cad. (€)" style="display: none; height: 44px; width: 100%; box-sizing: border-box; padding: 0 10px; border: 1.5px solid var(--border); border-radius: var(--radius-sm); background: var(--bg); font-weight: 600; font-size: 14px;">
        </div>
        <button type="button" class="remove-prod-btn" title="Rimuovi prodotto">&times;</button>
      `;

      const select = productRow.querySelector('.prod-select');
      const customInput = productRow.querySelector('.custom-prod-input');
      const qtyInput = productRow.querySelector('.prod-qty-input');
      const priceDisplay = productRow.querySelector('.prod-price-display');
      const customPriceInput = productRow.querySelector('.custom-prod-price-input');

      // Se ci sono dati pre-caricati
      if (data.name) {
        const optionExists = Array.from(select.options).some(opt => opt.value === data.name);
        if (optionExists) {
          select.value = data.name;
        } else {
          select.value = "Altro / Personalizzato";
          customInput.value = data.name;
          customInput.style.display = "block";
          if (data.price) {
            const unitPrice = data.price / (data.qty || 1);
            customPriceInput.value = unitPrice.toFixed(2);
          }
        }
      }

      // Gestione rimozione prodotto
      productRow.querySelector('.remove-prod-btn').addEventListener('click', function() {
        productRow.remove();
        recommendedProducts = recommendedProducts.filter(p => p.id !== prodId);
      });

      function updateRowPrice() {
        const prodVal = select.value;
        const qtyVal = parseInt(qtyInput.value) || 1;
        
        if (prodVal === 'Altro / Personalizzato') {
          customPriceInput.style.display = 'block';
          priceDisplay.style.display = 'none';
        } else {
          customPriceInput.style.display = 'none';
          priceDisplay.style.display = 'flex';
          const unitPrice = PRODUCT_PRICES[prodVal] || 0;
          priceDisplay.textContent = `€ ${(unitPrice * qtyVal).toFixed(2)}`;
        }
      }

      // Gestione mostra/nascondi custom input e aggiornamento prezzo
      select.addEventListener('change', function() {
        if (this.value === 'Altro / Personalizzato') {
          customInput.style.display = 'block';
        } else {
          customInput.style.display = 'none';
        }
        updateRowPrice();
      });

      qtyInput.addEventListener('input', updateRowPrice);
      customPriceInput.addEventListener('input', updateRowPrice);

      updateRowPrice();

      productsContainer.appendChild(productRow);
      recommendedProducts.push({ id: prodId });
      
      // Inizializza le icone Lucide all'interno della riga
      lucide.createIcons({
        attrs: {
          class: 'lucide'
        }
      });
    }

    addProductBtn.addEventListener('click', () => addProductRow());

    // Autocompilazione valori di default per il Mantenimento
    function updateMaintenanceDefaults() {
      if (!maintLevelSelect || !maintGenderSelect || !maintPriceUnicaInput || !maintPriceSedutaInput || !maintSavingsInput) return;
      const level = maintLevelSelect.value;
      const gender = maintGenderSelect.value;
      const defaults = MAINTENANCE_DEFAULTS[level][gender];
      if (defaults) {
        maintPriceUnicaInput.value = defaults.unica;
        maintPriceSedutaInput.value = defaults.seduta;
        maintSavingsInput.value = defaults.risparmio;
      }
    }

    if (maintLevelSelect) maintLevelSelect.addEventListener('change', updateMaintenanceDefaults);
    if (maintGenderSelect) maintGenderSelect.addEventListener('change', updateMaintenanceDefaults);

    // Gestione selezione Tipo Consulenza
    function selectConsultationType(type) {
      if (!consultationType) return;
      consultationType.value = type;
      applyAutoExpiry();

      // Aggiorna la classe attiva sui bottoni
      if (typeBtnIniziale) typeBtnIniziale.classList.toggle('active', type === 'iniziale');
      if (typeBtnControllo) typeBtnControllo.classList.toggle('active', type === 'controllo');
      if (typeBtnMantenimento) typeBtnMantenimento.classList.toggle('active', type === 'mantenimento');

      // Mostra o nasconde le sezioni e abilita/disabilita i relativi input
      if (type === 'controllo') {
        if (conditionalSectionsWrapper) {
          conditionalSectionsWrapper.style.display = 'none';
          conditionalSectionsWrapper.querySelectorAll('input, select, textarea').forEach(el => el.disabled = true);
        }
        if (maintenanceSectionsWrapper) {
          maintenanceSectionsWrapper.style.display = 'none';
          maintenanceSectionsWrapper.querySelectorAll('input, select, textarea').forEach(el => el.disabled = true);
        }
        if (productsSectionWrapper) {
          productsSectionWrapper.style.display = 'none';
          productsSectionWrapper.querySelectorAll('input, select, textarea').forEach(el => el.disabled = true);
        }
        if (expiryDateContainer) expiryDateContainer.style.display = 'none';
        if (expiryDate) {
          expiryDate.disabled = true;
        }
      } else if (type === 'mantenimento') {
        if (conditionalSectionsWrapper) {
          conditionalSectionsWrapper.style.display = 'none';
          conditionalSectionsWrapper.querySelectorAll('input, select, textarea').forEach(el => el.disabled = true);
        }
        if (maintenanceSectionsWrapper) {
          maintenanceSectionsWrapper.style.display = 'block';
          maintenanceSectionsWrapper.querySelectorAll('input, select, textarea').forEach(el => el.disabled = false);
          updateMaintenanceDefaults();
        }
        if (productsSectionWrapper) {
          productsSectionWrapper.style.display = 'block';
          productsSectionWrapper.querySelectorAll('input, select, textarea').forEach(el => el.disabled = false);
        }
        if (expiryDateContainer) expiryDateContainer.style.display = 'block';
        if (expiryDate) {
          expiryDate.disabled = false;
        }
      } else {
        // Iniziale
        if (conditionalSectionsWrapper) {
          conditionalSectionsWrapper.style.display = 'block';
          conditionalSectionsWrapper.querySelectorAll('input, select, textarea').forEach(el => el.disabled = false);
        }
        if (maintenanceSectionsWrapper) {
          maintenanceSectionsWrapper.style.display = 'none';
          maintenanceSectionsWrapper.querySelectorAll('input, select, textarea').forEach(el => el.disabled = true);
        }
        if (productsSectionWrapper) {
          productsSectionWrapper.style.display = 'block';
          productsSectionWrapper.querySelectorAll('input, select, textarea').forEach(el => el.disabled = false);
        }
        if (expiryDateContainer) expiryDateContainer.style.display = 'block';
        if (expiryDate) {
          expiryDate.disabled = false;
        }
      }
    }

    if (typeBtnIniziale) {
      typeBtnIniziale.addEventListener('click', () => selectConsultationType('iniziale'));
    }
    if (typeBtnControllo) {
      typeBtnControllo.addEventListener('click', () => selectConsultationType('controllo'));
    }
    if (typeBtnMantenimento) {
      typeBtnMantenimento.addEventListener('click', () => selectConsultationType('mantenimento'));
    }

    // 6. Invio Form & Generazione Link
    form.addEventListener('submit', async function(e) {
      e.preventDefault();

      const clientNameVal = document.getElementById('client-name').value.trim() || 'Cliente Senza Nome';
      const relationVal = document.getElementById('client-relazione').value.trim();
      const menuLinkVal = menuLink.value.trim() || DEFAULT_MENU;
      const salonHoursVal = salonHours.value.trim() || DEFAULT_HOURS;
      const typeVal = consultationType ? consultationType.value : 'iniziale';

      // Raccogli trattamenti/sedute
      const finalTreatments = [];
      let totalSessions = 0;
      let totalPrice = 0;
      let expiryDateVal = "";

      let maintenanceLevelVal = "";
      let maintenanceGenderVal = "";
      let maintenancePriceUnicaVal = "";
      let maintenancePriceSedutaVal = "";
      let maintenanceSavingsVal = "";
      
      if (typeVal === 'iniziale' || typeVal === 'mantenimento') {
        applyAutoExpiry(); // i giorni partono da quando si genera il link
        expiryDateVal = expiryDate ? expiryDate.value : "";
      }
      
      if (typeVal === 'iniziale') {
        document.querySelectorAll('.treatment-row').forEach(row => {
          const select = row.querySelector('.treat-type-select');
          const customInput = row.querySelector('.custom-treat-input');
          const qty = parseInt(row.querySelector('.treat-qty-input').value) || 1;
          const priceCad = parseFloat(row.querySelector('.treat-price-input').value) || 0;
          
          let name = select ? select.value : "";
          if (name === "Altro / Personalizzato") {
            name = customInput ? customInput.value.trim() : "";
          }
          
          if (name && name !== "Seleziona...") {
            finalTreatments.push({
              name,
              sessionsCount: qty,
              pricePerSession: priceCad
            });
            totalSessions += qty;
            totalPrice += qty * priceCad;
          }
        });
      }

      // Genera un nome cumulativo per la visualizzazione nello storico
      let mainTreatmentName = "Consulenza Personalizzata";
      if (typeVal === 'iniziale') {
        if (finalTreatments.length > 0) {
          mainTreatmentName = finalTreatments.map(t => `${t.sessionsCount}x ${t.name}`).join(", ");
        } else {
          mainTreatmentName = "Consulenza Iniziale";
        }
      } else if (typeVal === 'controllo') {
        mainTreatmentName = "Consulenza di Controllo";
      } else if (typeVal === 'mantenimento') {
        maintenanceLevelVal = maintLevelSelect ? maintLevelSelect.value : "base";
        maintenanceGenderVal = maintGenderSelect ? maintGenderSelect.value : "lei";
        maintenancePriceUnicaVal = maintPriceUnicaInput ? maintPriceUnicaInput.value.trim() : "";
        maintenancePriceSedutaVal = maintPriceSedutaInput ? maintPriceSedutaInput.value.trim() : "";
        maintenanceSavingsVal = maintSavingsInput ? maintSavingsInput.value.trim() : "";
        
        mainTreatmentName = `Mantenimento ${(maintenanceLevelVal || 'base').toUpperCase()} (${(maintenanceGenderVal || 'lei').toUpperCase()})`;
      }

      const isEditing = !!editingConsultationId;
      const loadingMsg = isEditing ? "Salvataggio delle modifiche nel database..." : (selectedPdfFile ? "Caricamento del report PDF ed inserimento nel database..." : "Salvataggio nel database...");
      showToast(isEditing ? "Aggiornamento in corso" : "Salvataggio in corso", loadingMsg, "loading");

      try {
        const clientId = isEditing ? editingConsultationId : ('c_' + Date.now() + Math.random().toString(36).substring(2, 7));
        let pdfUrl = existingPdfUrl || "";

        // Raccogli i prodotti inseriti
        const finalProducts = [];
        if (typeVal === 'iniziale' || typeVal === 'mantenimento') {
          document.querySelectorAll('.product-row').forEach(row => {
            const select = row.querySelector('.prod-select');
            const customInput = row.querySelector('.custom-prod-input');
            const qty = parseInt(row.querySelector('.prod-qty-input').value) || 1;
            const customPriceInput = row.querySelector('.custom-prod-price-input');
            
            let name = select.value;
            let price = 0;
            if (name === "Altro / Personalizzato") {
              name = customInput.value.trim() || "Prodotto Personalizzato";
              const unitPrice = parseFloat(customPriceInput.value) || 0;
              price = unitPrice * qty;
            } else {
              const unitPrice = PRODUCT_PRICES[name] || 0;
              price = unitPrice * qty;
            }
            
            if (name) {
              finalProducts.push({ name, qty, price });
            }
          });
        }

        if (firebaseActive) {
          // 1. Assicurati che l'utente sia autenticato prima di caricare
          if (!auth.currentUser || auth.currentUser.isAnonymous) {
            throw new Error("Sessione scaduta. Ricarica la pagina e rifai l'accesso.");
          }

          // 2. Carica PDF su Firebase Storage se è stato fornito un nuovo file
          if (selectedPdfFile) {
            console.log("Avvio upload PDF...");
            const storageRef = storage.ref().child(`consulenze_tricologia/${clientId}_${selectedPdfFile.name}`);
            const uploadTask = await storageRef.put(selectedPdfFile);
            pdfUrl = await uploadTask.ref.getDownloadURL();
            console.log("Upload completato con successo. URL:", pdfUrl);
          }

          // 3. Salva scheda cliente su Firestore
          const docData = {
            id: clientId,
            name: clientNameVal,
            pdfUrl: pdfUrl,
            relation: relationVal,
            type: typeVal,
            treatment: mainTreatmentName,
            sessions: totalSessions || 12,
            price: totalPrice || 0,
            treatments: finalTreatments,
            treatmentGender: (typeVal === 'iniziale' && treatmentGenderInput) ? treatmentGenderInput.value : "",
            expiryDate: expiryDateVal,
            products: finalProducts,
            menuLink: menuLinkVal,
            salonHours: salonHoursVal,
            maintenanceLevel: maintenanceLevelVal,
            maintenanceGender: maintenanceGenderVal,
            maintenancePriceUnica: maintenancePriceUnicaVal,
            maintenancePriceSeduta: maintenancePriceSedutaVal,
            maintenanceSavings: maintenanceSavingsVal,
            maintenanceSavingsHidden: (typeVal === 'mantenimento' && !maintenanceSavingsVal),
            updatedAt: firebase.firestore.FieldValue.serverTimestamp()
          };

          if (!isEditing) {
            docData.createdAt = firebase.firestore.FieldValue.serverTimestamp();
          }

          await db.collection('tricologia_consultations').doc(clientId).set(docData, { merge: true });
        } else {
          // Modalità Offline
          if (selectedPdfFile) {
            if (selectedPdfFile.size > 2 * 1024 * 1024) {
              throw new Error("Il file PDF è troppo grande per la modalità Offline (max 2MB). Configura Firebase.");
            }
            pdfUrl = await convertFileToBase64(selectedPdfFile);
          }

          const docData = {
            id: clientId,
            name: clientNameVal,
            pdfUrl: pdfUrl,
            relation: relationVal,
            type: typeVal,
            treatment: mainTreatmentName,
            sessions: totalSessions || 12,
            price: totalPrice || 0,
            treatments: finalTreatments,
            treatmentGender: (typeVal === 'iniziale' && treatmentGenderInput) ? treatmentGenderInput.value : "",
            expiryDate: expiryDateVal,
            products: finalProducts,
            menuLink: menuLinkVal,
            salonHours: salonHoursVal,
            maintenanceLevel: maintenanceLevelVal,
            maintenanceGender: maintenanceGenderVal,
            maintenancePriceUnica: maintenancePriceUnicaVal,
            maintenancePriceSeduta: maintenancePriceSedutaVal,
            maintenanceSavings: maintenanceSavingsVal,
            maintenanceSavingsHidden: (typeVal === 'mantenimento' && !maintenanceSavingsVal),
            updatedAt: new Date().toISOString()
          };

          if (!isEditing) {
            docData.createdAt = new Date().toISOString();
          }

          // Salva in localStorage
          let localData = JSON.parse(localStorage.getItem('beautri_local_consultations') || '[]');
          if (isEditing) {
            const idx = localData.findIndex(item => item.id === clientId);
            if (idx !== -1) {
              localData[idx] = { ...localData[idx], ...docData };
            } else {
              localData.push(docData);
            }
          } else {
            localData.push(docData);
          }
          localStorage.setItem('beautri_local_consultations', JSON.stringify(localData));
        }

        // Genera il link personalizzato per il cliente
        const baseUrl = window.location.origin + window.location.pathname.replace('index.html', '');
        const landingUrl = `${baseUrl}consultazione.html?id=${clientId}`;

        if (isEditing) {
          showToast("Consulenza Aggiornata!", "Le modifiche sono state salvate con successo. Il link del cliente mostrerà i nuovi dati.", "success", 4000);
          resetFormUI();
          const btnTabStorico = document.getElementById('btn-tab-storico');
          if (btnTabStorico) btnTabStorico.click();
        } else {
          // Copia automaticamente negli appunti
          let copied = false;
          try {
            await navigator.clipboard.writeText(landingUrl);
            copied = true;
          } catch(err) {
            console.warn("Copia negli appunti non riuscita automaticamente:", err);
          }

          // Mostra toast di successo e notifica di copia
          if (copied) {
            showToast("Link Copiato!", "La scheda è stata salvata ed il link è stato copiato negli appunti.", "success", 4000);
          } else {
            // Fallback se il browser blocca la scrittura degli appunti
            showToast("Scheda Salvata!", `Link: ${landingUrl}`, "success", 6000);
          }

          // Reset del form immediato per prepararlo a una nuova inserzione
          resetFormUI();
          loadClientsHistory();
        }

      } catch (err) {
        console.error(err);
        showToast("Errore Salvataggio", err.message || "Impossibile salvare i dati.", "error", 4000);
      }
    });

    // Funzioni di gestione della modalità Modifica Consulenza
    function showEditBanner(name) {
      if (editConsultationBanner) {
        editConsultationBanner.style.display = 'flex';
      }
      if (editBannerClientName) {
        editBannerClientName.textContent = name || 'Cliente';
      }
      if (btnSubmitConsultation) {
        btnSubmitConsultation.innerHTML = '<i data-lucide="save" style="width: 18px; height: 18px;"></i> Salva Modifiche Consulenza';
      }
      lucide.createIcons();
    }

    function hideEditBanner() {
      if (editConsultationBanner) {
        editConsultationBanner.style.display = 'none';
      }
      if (btnSubmitConsultation) {
        btnSubmitConsultation.innerHTML = '<i data-lucide="link" style="width: 18px; height: 18px;"></i> Genera Link e Salva';
      }
      lucide.createIcons();
    }

    if (btnCancelEditConsultation) {
      btnCancelEditConsultation.addEventListener('click', function() {
        resetFormUI();
        const btnTabStorico = document.getElementById('btn-tab-storico');
        if (btnTabStorico) btnTabStorico.click();
      });
    }

    function startEditConsultation(client) {
      editingConsultationId = client.id;
      existingPdfUrl = client.pdfUrl || "";

      // 1. Attiva la tab Nuova Consulenza
      const btnTabNuova = document.querySelector('.tab-btn[data-tab="tab-nuova"]');
      if (btnTabNuova) btnTabNuova.click();

      // 2. Pre-popola il nome cliente
      const clientNameInput = document.getElementById('client-name');
      if (clientNameInput) clientNameInput.value = client.name || "";

      // 3. Pre-popola la relazione
      const clientRelazioneInput = document.getElementById('client-relazione');
      if (clientRelazioneInput) clientRelazioneInput.value = client.relation || "";

      // 4. Tipo di consulenza
      const type = client.type || 'iniziale';
      selectConsultationType(type);

      // 5. PDF
      if (existingPdfUrl) {
        selectedPdfFile = null;
        pdfInput.value = "";
        fileNameLabel.textContent = `PDF allegato esistente (clicca ✕ per sostituire)`;
        fileInfo.classList.add('show');
        pdfDropzone.style.display = "none";
      } else {
        selectedPdfFile = null;
        pdfInput.value = "";
        fileInfo.classList.remove('show');
        pdfDropzone.style.display = "flex";
      }

      // 6. Trattamenti / Sedute
      setTreatmentGender(type === 'iniziale' ? (client.treatmentGender || "") : "", false);
      treatmentsContainer.innerHTML = "";
      if (type === 'iniziale') {
        if (client.treatments && client.treatments.length > 0) {
          client.treatments.forEach(t => addTreatmentRow(t));
        } else if (client.treatment) {
          addTreatmentRow({
            name: client.treatment,
            sessionsCount: client.sessions || 1,
            pricePerSession: client.sessions ? (client.price / client.sessions) : client.price
          });
        } else {
          addTreatmentRow();
        }

        if (expiryDate) {
          expiryDate.value = client.expiryDate || "";
        }
      } else {
        addTreatmentRow();
      }

      // 7. Mantenimento
      if (type === 'mantenimento') {
        if (maintLevelSelect && client.maintenanceLevel) maintLevelSelect.value = client.maintenanceLevel;
        if (maintGenderSelect && client.maintenanceGender) maintGenderSelect.value = client.maintenanceGender;
        if (maintPriceUnicaInput) maintPriceUnicaInput.value = client.maintenancePriceUnica || "";
        if (maintPriceSedutaInput) maintPriceSedutaInput.value = client.maintenancePriceSeduta || "";
        if (maintSavingsInput) maintSavingsInput.value = client.maintenanceSavings || "";
        if (expiryDate) expiryDate.value = client.expiryDate || "";
      }

      // 8. Prodotti
      productsContainer.innerHTML = "";
      recommendedProducts = [];
      if (client.products && client.products.length > 0) {
        client.products.forEach(p => addProductRow(p));
      }

      // 9. Informazioni Default (Menu e Orari)
      if (menuLink && client.menuLink) menuLink.value = client.menuLink;
      if (salonHours && client.salonHours) salonHours.value = client.salonHours;

      // 10. Mostra banner informativo di modifica
      showEditBanner(client.name);

      // Scroll to top
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    // Funzione per il reset completo del form e dell'interfaccia
    function resetFormUI() {
      editingConsultationId = null;
      existingPdfUrl = null;
      hideEditBanner();
      form.reset();
      selectedPdfFile = null;
      pdfInput.value = "";
      fileInfo.classList.remove('show');
      pdfDropzone.style.display = "flex";
      productsContainer.innerHTML = "";
      recommendedProducts = [];
      
      treatmentsContainer.innerHTML = "";
      setTreatmentGender("", false);
      addTreatmentRow();

      // Reset dei bottoni tipo consulenza
      if (consultationType) {
        consultationType.value = 'iniziale';
        if (typeBtnIniziale) typeBtnIniziale.classList.add('active');
        if (typeBtnControllo) typeBtnControllo.classList.remove('active');
        if (typeBtnMantenimento) typeBtnMantenimento.classList.remove('active');
        if (conditionalSectionsWrapper) {
          conditionalSectionsWrapper.style.display = 'block';
          conditionalSectionsWrapper.querySelectorAll('input, select, textarea').forEach(el => el.disabled = false);
        }
        if (maintenanceSectionsWrapper) {
          maintenanceSectionsWrapper.style.display = 'none';
          maintenanceSectionsWrapper.querySelectorAll('input, select, textarea').forEach(el => el.disabled = true);
          if (maintLevelSelect) maintLevelSelect.value = 'base';
          if (maintGenderSelect) maintGenderSelect.value = 'lei';
        }
        if (productsSectionWrapper) {
          productsSectionWrapper.style.display = 'block';
          productsSectionWrapper.querySelectorAll('input, select, textarea').forEach(el => el.disabled = false);
        }
        if (expiryDateContainer) expiryDateContainer.style.display = 'block';
        if (expiryDate) {
          expiryDate.disabled = false;
        }
      }

      loadDefaultValues();

      if (successView) successView.style.display = "none";
      form.style.display = "block";
    }

    // Reset del form manuale per una nuova scheda
    if (btnResetForm) btnResetForm.addEventListener('click', resetFormUI);
    if (btnResetFormMain) btnResetFormMain.addEventListener('click', resetFormUI);

    // Helper per convertire file in base64
    function convertFileToBase64(file) {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.readAsDataURL(file);
        reader.onload = () => resolve(reader.result);
        reader.onerror = error => reject(error);
      });
    }

    // Helper per ottenere una chiave canonica indipendente dall'ordine delle parole (es: "Mario Rossi" === "Rossi Mario")
    function getCanonicalNameKey(name) {
      if (!name || typeof name !== 'string') return 'cliente senza nome';
      
      const cleanStr = name
        .toLowerCase()
        .normalize("NFD").replace(/[\u0300-\u036f]/g, "") // Rimuove accenti
        .replace(/[^a-z0-9\s]/g, ' ') // Rimuove punteggiatura, virgole, trattini
        .trim();

      const tokens = cleanStr.split(/\s+/).filter(t => t.length > 0);
      if (tokens.length === 0) return 'cliente senza nome';

      tokens.sort();
      return tokens.join(' ');
    }

    // Helper per formattare con eleganza le iniziali maiuscole (es. Mario Rossi)
    function formatNameTitleCase(str) {
      if (!str) return '';
      return str.trim().split(/\s+/).map(word => {
        if (!word) return '';
        if (word.includes("'")) {
          return word.split("'").map(p => p.charAt(0).toUpperCase() + p.slice(1).toLowerCase()).join("'");
        }
        return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
      }).join(' ');
    }

    // ── GESTIONE NOTIFICHE SCADENZA OFFERTE ──
    function getDismissedNotificationsMap() {
      try {
        return JSON.parse(localStorage.getItem('beautri_dismissed_notifications') || '{}');
      } catch (e) {
        return {};
      }
    }

    function markNotificationDismissedLocal(docId) {
      const map = getDismissedNotificationsMap();
      map[docId] = true;
      localStorage.setItem('beautri_dismissed_notifications', JSON.stringify(map));
    }

    function computeActiveNotifications(items) {
      const dismissedMap = getDismissedNotificationsMap();
      const now = new Date();
      const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      const activeNotifs = [];

      items.forEach(item => {
        if (!item || !item.id) return;
        // Escludi schede interne, questionari pre-consulenza e segnaposto cartelle
        if (item.recordType === 'scheda_interna' || item.recordType === 'questionario_pre' || item.recordType === 'folder_placeholder') {
          return;
        }
        // Considera solo Consulenza Iniziale (Percorso Intensivo) e Percorso di Mantenimento
        const type = item.type || 'iniziale';
        if (type !== 'iniziale' && type !== 'mantenimento') {
          return;
        }
        // Escludi se già spuntata/rimossa da Daniela
        if (item.notifDismissed === true || dismissedMap[item.id] === true) {
          return;
        }

        // Durata offerta: 2 giorni per Consulenza Iniziale, 10 giorni per Percorso di Mantenimento
        const defaultDurationDays = (type === 'mantenimento') ? 10 : 2;

        let createdDayStart = null;
        if (item.createdAt) {
          const cDate = item.createdAt.seconds ? new Date(item.createdAt.seconds * 1000) : new Date(item.createdAt);
          if (!isNaN(cDate.getTime())) {
            createdDayStart = new Date(cDate.getFullYear(), cDate.getMonth(), cDate.getDate());
          }
        }

        let expiryDayStart = null;
        if (item.expiryDate && typeof item.expiryDate === 'string') {
          const parts = item.expiryDate.split('-').map(Number);
          if (parts.length === 3 && !isNaN(parts[0]) && !isNaN(parts[1]) && !isNaN(parts[2])) {
            const parsedExp = new Date(parts[0], parts[1] - 1, parts[2]);
            if (!isNaN(parsedExp.getTime())) {
              // Se la data nel form era rimasta al default generico di +30 giorni dalla creazione,
              // calcola la scadenza reale in base alla durata prevista (2 giorni iniziale, 10 giorni mantenimento)
              if (createdDayStart) {
                const diffDaysFromCreated = Math.round((parsedExp.getTime() - createdDayStart.getTime()) / 86400000);
                if (diffDaysFromCreated === 30) {
                  expiryDayStart = new Date(createdDayStart.getFullYear(), createdDayStart.getMonth(), createdDayStart.getDate() + defaultDurationDays);
                } else {
                  expiryDayStart = parsedExp;
                }
              } else {
                expiryDayStart = parsedExp;
              }
            }
          }
        }

        if (!expiryDayStart && createdDayStart) {
          expiryDayStart = new Date(createdDayStart.getFullYear(), createdDayStart.getMonth(), createdDayStart.getDate() + defaultDurationDays);
        }

        if (!expiryDayStart) return;

        // Escludi dalla sezione notifiche tutte le offerte scadute il 18/11/2026 o precedentemente
        // (già gestite manualmente da Daniela), senza modificare alcun dato del cliente
        const manualCutoffDate = new Date(2026, 10, 18);
        if (expiryDayStart.getTime() <= manualCutoffDate.getTime()) {
          return;
        }

        // La notifica scatta il giorno dopo la scadenza dell'offerta (todayStart > expiryDayStart)
        if (todayStart.getTime() > expiryDayStart.getTime()) {
          activeNotifs.push({
            client: item,
            type: type,
            expiryDayStart: expiryDayStart,
            createdDayStart: createdDayStart
          });
        }
      });

      // Ordina dalla scadenza più recente alla più vecchia
      activeNotifs.sort((a, b) => b.expiryDayStart.getTime() - a.expiryDayStart.getTime());
      return activeNotifs;
    }

    function updateNotificationBadges(count) {
      if (notifBadge) {
        if (count > 0) {
          notifBadge.textContent = String(count);
          notifBadge.style.display = 'inline-flex';
        } else {
          notifBadge.textContent = '0';
          notifBadge.style.display = 'none';
        }
      }
      if (notifSectionCountBadge) {
        if (count > 0) {
          notifSectionCountBadge.textContent = count === 1 ? '1 notifica attiva' : `${count} notifiche attive`;
          notifSectionCountBadge.style.display = 'inline-block';
        } else {
          notifSectionCountBadge.style.display = 'none';
        }
      }
    }

    function openClientFolderFromNotification(client) {
      if (!client) return;
      const targetKey = getCanonicalNameKey(client.name || 'Cliente Senza Nome');

      // 1. Passa alla tab Storico Clienti
      document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
      const btnTabStorico = document.getElementById('btn-tab-storico');
      if (btnTabStorico) btnTabStorico.classList.add('active');

      tabNuova.classList.remove('active');
      if (tabSchedaInterna) tabSchedaInterna.classList.remove('active');
      if (tabNotifiche) tabNotifiche.classList.remove('active');
      tabStorico.classList.add('active');

      // 2. Ripristina eventuale filtro di ricerca e renderizza la lista completa
      if (searchInput && searchInput.value) {
        searchInput.value = '';
      }
      if (cachedHistoryItems && cachedHistoryItems.length > 0) {
        renderClientsList(cachedHistoryItems);
      }

      // 3. Trova la cartella del cliente, aprila e scorri fino ad essa
      setTimeout(() => {
        const allFolders = clientsList.querySelectorAll('.client-folder-details');
        let targetFolder = null;
        allFolders.forEach(folderEl => {
          if (folderEl.getAttribute('data-folder-key') === targetKey) {
            targetFolder = folderEl;
          }
        });

        if (targetFolder) {
          targetFolder.open = true;
          targetFolder.classList.add('folder-highlight-pulse');
          targetFolder.scrollIntoView({ behavior: 'smooth', block: 'center' });
          setTimeout(() => {
            targetFolder.classList.remove('folder-highlight-pulse');
          }, 3000);
        }
      }, 60);
    }

    async function dismissNotification(clientId) {
      markNotificationDismissedLocal(clientId);

      // Aggiorna lo stato in memoria
      cachedHistoryItems.forEach(item => {
        if (item.id === clientId) {
          item.notifDismissed = true;
        }
      });

      // Rirenderizza subito le notifiche e il badge rosso
      renderNotificationsList(cachedHistoryItems);

      // Salva anche su Firestore o localStorage senza alterare gli altri campi del documento
      try {
        if (firebaseActive) {
          await db.collection('tricologia_consultations').doc(clientId).set({
            notifDismissed: true
          }, { merge: true });
        } else {
          let localData = JSON.parse(localStorage.getItem('beautri_local_consultations') || '[]');
          localData = localData.map(item => {
            if (item.id === clientId) {
              return { ...item, notifDismissed: true };
            }
            return item;
          });
          localStorage.setItem('beautri_local_consultations', JSON.stringify(localData));
        }
      } catch (err) {
        console.warn("Impossibile sincronizzare rimozione notifica sul cloud:", err);
      }
    }

    function renderNotificationsList(items) {
      if (!notificationsList) return;
      const activeNotifs = computeActiveNotifications(items);
      updateNotificationBadges(activeNotifs.length);

      if (activeNotifs.length === 0) {
        notificationsList.innerHTML = `
          <div class="q-card no-clients" style="padding: 40px 20px; text-align: center;">
            <i data-lucide="check-circle-2" style="width: 36px; height: 36px; color: #22C55E; margin-bottom: 10px;"></i>
            <div style="font-size: 16px; font-weight: 700; color: var(--dark); margin-bottom: 4px;">Nessuna notifica in sospeso</div>
            <div style="font-size: 13px; color: var(--gray);">Tutte le offerte scadute sono state gestite.</div>
          </div>
        `;
        lucide.createIcons();
        return;
      }

      notificationsList.innerHTML = "";

      activeNotifs.forEach(notif => {
        const client = notif.client;
        const displayName = escHtml(formatNameTitleCase(client.name || 'Cliente Senza Nome'));
        const isMaint = notif.type === 'mantenimento';

        const expDateStr = notif.expiryDayStart.toLocaleDateString('it-IT', {
          day: '2-digit',
          month: '2-digit',
          year: 'numeric'
        });

        const badgeClass = isMaint ? 'mantenimento' : 'iniziale';
        const badgeLabel = isMaint ? 'Percorso di Mantenimento (10 giorni)' : 'Consulenza Iniziale • Percorso Intensivo (2 giorni)';

        const messageHtml = isMaint
          ? `Ieri è scaduta l'offerta di <strong>${displayName}</strong> per il percorso di mantenimento`
          : `Ieri è scaduta l'offerta per il percorso intensivo di <strong>${displayName}</strong>`;

        const card = document.createElement('div');
        card.className = 'notif-card';
        card.innerHTML = `
          <div class="notif-card-body" title="Clicca per aprire la cartella di ${displayName}">
            <span class="notif-type-badge ${badgeClass}">${badgeLabel}</span>
            <div class="notif-message">${messageHtml}</div>
            <div class="notif-meta">
              <span>Scadenza offerta: ${expDateStr}</span>
              <span>•</span>
              <span class="notif-open-folder-hint">
                <i data-lucide="folder-open" style="width: 13px; height: 13px;"></i>
                Apri cartella cliente →
              </span>
            </div>
          </div>
          <button type="button" class="notif-check-btn" title="Segna come già contattato e rimuovi notifica" aria-label="Rimuovi notifica">
            <i data-lucide="check" style="width: 22px; height: 22px; stroke-width: 3;"></i>
          </button>
        `;

        card.querySelector('.notif-card-body').onclick = () => {
          openClientFolderFromNotification(client);
        };

        card.querySelector('.notif-check-btn').onclick = (e) => {
          e.stopPropagation();
          dismissNotification(client.id);
        };

        notificationsList.appendChild(card);
      });

      lucide.createIcons();
    }

    // 7. Storico Clienti (Caricamento e Filtro)
    async function loadClientsHistory() {
      clientsList.innerHTML = '<div class="no-clients">Caricamento dello storico...</div>';
      
      try {
        let items = [];

        if (firebaseActive) {
          // Lo storico si legge solo dopo l'accesso con email e password
          if (!auth || !auth.currentUser || auth.currentUser.isAnonymous) {
            clientsList.innerHTML = '';
            return;
          }
          const snapshot = await db.collection('tricologia_consultations').orderBy('createdAt', 'desc').get();
          snapshot.forEach(doc => {
            const data = doc.data();
            items.push(data);
          });
        } else {
          // Leggi da localStorage
          const consultations = JSON.parse(localStorage.getItem('beautri_local_consultations') || '[]');
          const schedeInterne = JSON.parse(localStorage.getItem('beautri_offline_consultations') || '[]');
          items = [...consultations, ...schedeInterne];
          // Ordina per data decrescente
          items.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
        }

        cachedHistoryItems = items;
        renderClientsList(items);
        renderNotificationsList(items);

        // Associa ricerca in tempo reale (supporta qualsiasi ordine delle parole)
        searchInput.oninput = function() {
          const query = this.value.toLowerCase().trim();
          if (!query) {
            renderClientsList(items);
            return;
          }

          const queryTokens = query
            .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
            .replace(/[^a-z0-9\s]/g, ' ')
            .split(/\s+/)
            .filter(t => t.length > 0);

          const filtered = items.filter(item => {
            const rawText = `${item.name || ''} ${item.treatment || ''} ${item.relation || ''}`
              .toLowerCase()
              .normalize("NFD").replace(/[\u0300-\u036f]/g, "");

            return queryTokens.every(token => rawText.includes(token));
          });

          renderClientsList(filtered);
        };

      } catch (err) {
        console.error("Errore recupero storico:", err);
        clientsList.innerHTML = '<div class="no-clients" style="color: var(--red);">Impossibile caricare lo storico dei clienti.</div>';
      }
    }

    // PDF Close handler wire
    if (pdfModalClose) {
      pdfModalClose.onclick = () => {
        pdfModal.style.display = 'none';
        pdfModalIframe.src = '';
      };
    }
    if (pdfModal) {
      pdfModal.onclick = (e) => {
        if (e.target === pdfModal) {
          pdfModal.style.display = 'none';
          pdfModalIframe.src = '';
        }
      };
    }

    // Pulsante Crea Nuova Cartella
    const btnCreateFolder = document.getElementById('btn-create-folder');
    if (btnCreateFolder) {
      btnCreateFolder.onclick = async () => {
        const folderName = prompt("Inserisci il nome e cognome per la nuova cartella:");
        if (!folderName || !folderName.trim()) return;

        showToast("Creazione cartella...", "Salvataggio...", "loading");
        try {
          const folderId = 'folder_' + Date.now();
          const placeholderDoc = {
            id: folderId,
            name: folderName.trim(),
            recordType: 'folder_placeholder',
            createdAt: new Date().toISOString()
          };

          if (firebaseActive) {
            await db.collection('tricologia_consultations').doc(folderId).set(placeholderDoc);
          } else {
            let schedeData = JSON.parse(localStorage.getItem('beautri_offline_consultations') || '[]');
            schedeData.push(placeholderDoc);
            localStorage.setItem('beautri_offline_consultations', JSON.stringify(schedeData));
          }

          showToast("Cartella creata", "Cartella '" + folderName + "' creata con successo.", "success", 1500);
          loadClientsHistory();
        } catch(err) {
          console.error("Errore creazione cartella:", err);
          showToast("Errore", "Impossibile creare la cartella.", "error", 3000);
        }
      };
    }

    async function moveDocumentToFolder(docId, targetFolderName) {
      showToast("Spostamento in corso", "Salvataggio...", "loading");
      try {
        if (firebaseActive) {
          await db.collection('tricologia_consultations').doc(docId).update({
            name: targetFolderName
          });
        } else {
          // Aggiorna offline
          let schedeData = JSON.parse(localStorage.getItem('beautri_offline_consultations') || '[]');
          let localData = JSON.parse(localStorage.getItem('beautri_local_consultations') || '[]');

          let found = false;
          schedeData = schedeData.map(item => {
            if (item.id === docId) { item.name = targetFolderName; found = true; }
            return item;
          });
          if (!found) {
            localData = localData.map(item => {
              if (item.id === docId) { item.name = targetFolderName; }
              return item;
            });
          }

          localStorage.setItem('beautri_offline_consultations', JSON.stringify(schedeData));
          localStorage.setItem('beautri_local_consultations', JSON.stringify(localData));
        }

        showToast("Spostato", "Documento inserito nella cartella " + targetFolderName, "success", 1500);
        loadClientsHistory();
      } catch (err) {
        console.error("Errore spostamento:", err);
        showToast("Errore", "Impossibile spostare il documento.", "error", 3000);
      }
    }

    function renderClientsList(items) {
      if (items.length === 0) {
        clientsList.innerHTML = '<div class="no-clients">Nessun cliente trovato nello storico.</div>';
        return;
      }

      clientsList.innerHTML = "";

      // 1. Raggruppa i documenti per chiave canonica del nome (indipendentemente dall'ordine Nome/Cognome)
      const groups = {};
      items.forEach(client => {
        const rawName = client.name || 'Cliente Senza Nome';
        const canonicalKey = getCanonicalNameKey(rawName);
        if (!groups[canonicalKey]) {
          groups[canonicalKey] = {
            displayName: rawName.trim(),
            documents: []
          };
        }
        groups[canonicalKey].documents.push(client);
      });

      // Helper per ricavare una data valida (timestamp o millisecondi)
      function getTimestamp(client) {
        if (!client.createdAt) return 0;
        return client.createdAt.seconds ? (client.createdAt.seconds * 1000) : new Date(client.createdAt).getTime();
      }

      // 2. Converti in un array di cartelle e ordinale per data dell'attività più recente
      const folders = Object.values(groups).map(g => {
        g.documents.sort((a, b) => {
          const diff = getTimestamp(b) - getTimestamp(a);
          if (diff !== 0) return diff;
          // Se hanno lo stesso timestamp (creazione simultanea), mostra prima quella modificabile/modificata
          if (a.status === 'originale' && b.status !== 'originale') return 1;
          if (a.status !== 'originale' && b.status === 'originale') return -1;
          return 0;
        });
        g.latestActivity = getTimestamp(g.documents[0]);

        // Scegli il miglior nome visivo della cartella: preferisci una cartella esplicita, una consulenza o il documento più recente
        const preferredDoc = g.documents.find(d => d.recordType === 'folder_placeholder' || d.recordType === 'scheda_interna' || (!d.recordType && d.treatment)) || g.documents[0];
        if (preferredDoc && preferredDoc.name) {
          g.displayName = formatNameTitleCase(preferredDoc.name);
        }

        return g;
      });

      // Ordina le cartelle: la cartella con attività più recente va in cima
      folders.sort((a, b) => b.latestActivity - a.latestActivity);

      // 3. Renderizza le cartelle
      folders.forEach(folder => {
        const folderDetails = document.createElement('details');
        folderDetails.className = 'client-folder-details';
        folderDetails.setAttribute('data-folder-key', getCanonicalNameKey(folder.displayName));

        // Filtra i placeholder per contare i soli documenti reali
        const realDocs = folder.documents.filter(d => d.recordType !== 'folder_placeholder');
        const docCount = realDocs.length;
        const docWord = docCount === 1 ? 'documento' : 'documenti';

        folderDetails.innerHTML = `
          <summary class="client-folder-summary">
            <div class="folder-header">
              <i data-lucide="folder" style="width: 18px; height: 18px; color: var(--gold); margin-right: 4px; vertical-align: middle;"></i>
              <span class="folder-name">${escHtml(folder.displayName)}</span>
              <span class="folder-count">${docCount} ${docWord}</span>
            </div>
            <i data-lucide="chevron-down" class="chevron-icon"></i>
          </summary>
          <div class="folder-content"></div>
        `;

        const summary = folderDetails.querySelector('.client-folder-summary');
        
        // --- DRAG & DROP ON FOLDER ---
        summary.ondragover = (e) => {
          e.preventDefault();
          summary.style.background = 'rgba(245, 194, 0, 0.1)';
          summary.style.border = '2px dashed var(--gold)';
          summary.style.borderRadius = '8px';
        };
        summary.ondragleave = () => {
          summary.style.background = '';
          summary.style.border = '';
          summary.style.borderRadius = '';
        };
        summary.ondrop = async (e) => {
          e.preventDefault();
          summary.style.background = '';
          summary.style.border = '';
          summary.style.borderRadius = '';
          const docId = e.dataTransfer.getData('text/plain');
          if (docId) {
            moveDocumentToFolder(docId, folder.displayName);
          }
        };

        const folderContent = folderDetails.querySelector('.folder-content');

        // Se non ci sono documenti reali, mostra messaggio segnaposto
        if (realDocs.length === 0) {
          const emptyMsg = document.createElement('div');
          emptyMsg.className = 'no-clients';
          emptyMsg.style.padding = '12px';
          emptyMsg.style.fontSize = '12px';
          emptyMsg.textContent = "Cartella vuota. Trascina qui un file o usa 'Sposta' per inserire documenti.";
          folderContent.appendChild(emptyMsg);
        }

        folder.documents.forEach(client => {
          // Salta il rendering del file segnaposto interno
          if (client.recordType === 'folder_placeholder') return;

          const card = document.createElement('div');
          card.className = 'client-card';
          card.id = `card-${client.id}`;

          // --- MAKE DRAGGABLE ---
          card.draggable = true;
          card.ondragstart = (e) => {
            e.dataTransfer.setData('text/plain', client.id);
            card.style.opacity = '0.5';
          };
          card.ondragend = () => {
            card.style.opacity = '1';
          };

          let dateStr = "N/D";
          if (client.createdAt) {
            const dateObj = client.createdAt.seconds ? new Date(client.createdAt.seconds * 1000) : new Date(client.createdAt);
            dateStr = dateObj.toLocaleDateString('it-IT', { day: '2-digit', month: '2-digit', year: 'numeric' });
          }

          const isScheda = client.recordType === 'scheda_interna';
          const isPreConsulenza = client.recordType === 'questionario_pre';
          const hideCopyBtn = isScheda || isPreConsulenza;
          
          let subText = "";
          if (isScheda) {
            subText = `<span style="background: rgba(245, 194, 0, 0.15); color: var(--gold); padding: 2px 6px; border-radius: 4px; font-weight: 700; font-size: 11px; margin-right: 6px;">SCHEDA INTERNA</span> Caso: ${escHtml((client.casoTipo || 'generico').toUpperCase())}`;
          } else if (isPreConsulenza) {
            let label = "PRE-CONSULENZA (DA MODIFICARE)";
            let badgeBg = "rgba(245, 158, 11, 0.15)";
            let badgeColor = "#d97706";
            
            if (client.status === 'originale') {
              label = "PRE-CONSULENZA (ORIGINALE)";
              badgeBg = "rgba(107, 114, 128, 0.15)";
              badgeColor = "#4b5563";
            } else if (client.status === 'modificato') {
              label = "PRE-CONSULENZA (MODIFICATO)";
              badgeBg = "rgba(16, 185, 129, 0.15)";
              badgeColor = "#047857";
            }
            subText = `<span style="background: ${badgeBg}; color: ${badgeColor}; padding: 2px 6px; border-radius: 4px; font-weight: 700; font-size: 11px; margin-right: 6px;">${label}</span>`;
          } else {
            subText = `${escHtml(client.treatment)} (${escHtml(client.sessions)} sedute - €${(Number(client.price) || 0).toFixed(2)})`;
          }

          card.innerHTML = `
            <div class="client-meta">
              <span class="client-sub" style="font-size: 14px; font-weight:600; color: var(--black); white-space: normal; overflow: visible; text-overflow: clip;">${subText}</span>
              <span class="client-date">Registrato il ${dateStr}</span>
            </div>
            <div class="client-actions">
              <button type="button" class="btn-icon-only btn-view" title="${(isScheda || isPreConsulenza) ? 'Visualizza Scheda' : 'Visualizza Landing Page'}">
                <i data-lucide="${(isScheda || isPreConsulenza) ? 'file-text' : 'eye'}" style="width: 16px; height: 16px;"></i>
              </button>
              <button type="button" class="btn-icon-only btn-edit" title="Modifica Consulenza" style="${(isScheda || isPreConsulenza) ? 'display: none;' : ''}">
                <i data-lucide="pencil" style="width: 16px; height: 16px;"></i>
              </button>
              <button type="button" class="btn-icon-only btn-copy" title="Copia Link" style="${hideCopyBtn ? 'display: none;' : ''}">
                <i data-lucide="copy" style="width: 16px; height: 16px;"></i>
              </button>
              <button type="button" class="btn-icon-only btn-move" title="Sposta in cartella">
                <i data-lucide="folder-input" style="width: 16px; height: 16px;"></i>
              </button>
              <button type="button" class="btn-icon-only btn-delete" style="color: var(--red); border-color: rgba(239, 68, 68, 0.2);" title="Elimina">
                <i data-lucide="trash-2" style="width: 16px; height: 16px;"></i>
              </button>
            </div>
          `;

          const baseUrl = window.location.origin + window.location.pathname.replace('index.html', '');
          const clientLandingUrl = `${baseUrl}consultazione.html?id=${client.id}`;

          card.querySelector('.btn-view').onclick = () => {
            if (isScheda) {
              pdfModalIframe.src = 'scheda.html?id=' + client.id;
              pdfModal.style.display = 'flex';
            } else if (isPreConsulenza) {
              pdfModalIframe.src = 'visualizza-pre.html?id=' + client.id;
              pdfModal.style.display = 'flex';
            } else {
              window.location.href = clientLandingUrl + "&admin=true";
            }
          };

          if (!isScheda && !isPreConsulenza) {
            const btnEdit = card.querySelector('.btn-edit');
            if (btnEdit) {
              btnEdit.onclick = () => {
                startEditConsultation(client);
              };
            }
          }

          if (!hideCopyBtn) {
            card.querySelector('.btn-copy').onclick = async () => {
              try {
                await navigator.clipboard.writeText(clientLandingUrl);
                showToast("Copiato!", "Il link è stato copiato negli appunti.", "success", 1500);
              } catch(err) {
                showToast("Errore copia", "Impossibile copiare.", "error", 2000);
              }
            };
          }

          // --- CLICK TO MOVE ---
          card.querySelector('.btn-move').onclick = () => {
            const folderNames = Object.keys(groups).map(k => groups[k].displayName);
            if (folderNames.length === 0) {
              alert("Nessuna cartella disponibile.");
              return;
            }

            let msg = "Sposta questo documento in una delle seguenti cartelle:\n\n";
            folderNames.forEach((name, i) => {
              msg += `${i + 1}. ${name}\n`;
            });
            msg += "\nInserisci il numero della cartella di destinazione:";

            const choice = prompt(msg);
            if (choice === null) return;
            const idx = parseInt(choice, 10) - 1;
            if (idx >= 0 && idx < folderNames.length) {
              moveDocumentToFolder(client.id, folderNames[idx]);
            } else {
              alert("Scelta non valida.");
            }
          };

          card.querySelector('.btn-delete').onclick = async () => {
            let typeName = 'la consulenza';
            if (isScheda) typeName = 'la scheda interna';
            if (isPreConsulenza) typeName = 'il questionario pre-consulenza';

            if (confirm(`Sei sicuro di voler eliminare ${typeName} di ${client.name}? Questa azione non può essere annullata.`)) {
              showToast("Eliminazione in corso", "Rimozione in corso...", "loading");
              try {
                if (firebaseActive) {
                  await db.collection('tricologia_consultations').doc(client.id).delete();
                } else {
                  if (isScheda || isPreConsulenza) {
                    let schedeData = JSON.parse(localStorage.getItem('beautri_offline_consultations') || '[]');
                    schedeData = schedeData.filter(item => item.id !== client.id);
                    localStorage.setItem('beautri_offline_consultations', JSON.stringify(schedeData));
                  } else {
                    let localData = JSON.parse(localStorage.getItem('beautri_local_consultations') || '[]');
                    localData = localData.filter(item => item.id !== client.id);
                    localStorage.setItem('beautri_local_consultations', JSON.stringify(localData));
                  }
                }
                
                card.remove();
                cachedHistoryItems = cachedHistoryItems.filter(item => item.id !== client.id);
                renderNotificationsList(cachedHistoryItems);
                showToast("Eliminato", "Elemento rimosso con successo.", "success", 1800);
                
                // Aggiorna contatore
                const newRealDocs = folderContent.querySelectorAll('.client-card');
                if (newRealDocs.length === 0) {
                  const hasPlaceholder = folder.documents.some(d => d.recordType === 'folder_placeholder');
                  if (hasPlaceholder) {
                    folderContent.innerHTML = `<div class="no-clients" style="padding: 12px; font-size: 12px;">Cartella vuota. Trascina qui un file o usa 'Sposta' per inserire documenti.</div>`;
                    folderDetails.querySelector('.folder-count').textContent = `0 documenti`;
                  } else {
                    folderDetails.remove();
                  }
                } else {
                  const newCount = newRealDocs.length;
                  const newWord = newCount === 1 ? 'documento' : 'documenti';
                  folderDetails.querySelector('.folder-count').textContent = `${newCount} ${newWord}`;
                }

                if (clientsList.children.length === 0) {
                  clientsList.innerHTML = '<div class="no-clients">Nessun cliente trovato nello storico.</div>';
                }
              } catch(e) {
                showToast("Errore", "Impossibile rimuovere l'elemento.", "error", 3000);
              }
            }
          };

          folderContent.appendChild(card);
        });

        clientsList.appendChild(folderDetails);
      });

      // Rendi le nuove icone
      lucide.createIcons();
    }

    // 8. Gestione Impostazioni Drawer (Firebase Config)
    settingsTrigger.onclick = () => {
      // Carica i valori correnti nel drawer
      const savedConfig = localStorage.getItem('beautri_firebase_config');
      const currentConfig = savedConfig ? JSON.parse(savedConfig) : window.FIREBASE_CONFIG_LOCAL;

      const isFirebaseEnabled = localStorage.getItem('beautri_firebase_enabled') !== 'false';
      document.getElementById('set-firebase-enable').checked = isFirebaseEnabled;

      if (currentConfig) {
        document.getElementById('set-api-key').value = currentConfig.apiKey || "";
        document.getElementById('set-project-id').value = currentConfig.projectId || "";
        document.getElementById('set-auth-domain').value = currentConfig.authDomain || "";
        document.getElementById('set-storage-bucket').value = currentConfig.storageBucket || "";
        document.getElementById('set-app-id').value = currentConfig.appId || "";
      }

      settingsDrawer.classList.add('open');
      settingsOverlay.classList.add('show');
    };

    const closeSettings = () => {
      settingsDrawer.classList.remove('open');
      settingsOverlay.classList.remove('show');
    };

    settingsClose.onclick = closeSettings;
    settingsOverlay.onclick = closeSettings;

    settingsForm.onsubmit = function(e) {
      e.preventDefault();
      
      const isChecked = document.getElementById('set-firebase-enable').checked;
      localStorage.setItem('beautri_firebase_enabled', isChecked ? 'true' : 'false');
      
      const newConfig = {
        apiKey: document.getElementById('set-api-key').value.trim(),
        projectId: document.getElementById('set-project-id').value.trim(),
        authDomain: document.getElementById('set-auth-domain').value.trim(),
        storageBucket: document.getElementById('set-storage-bucket').value.trim(),
        appId: document.getElementById('set-app-id').value.trim()
      };

      if (!newConfig.apiKey || !newConfig.projectId) {
        // Se svuota i campi, ripristina default
        localStorage.removeItem('beautri_firebase_config');
      } else {
        localStorage.setItem('beautri_firebase_config', JSON.stringify(newConfig));
      }

      showToast("Configurazione Salvata", "Riavvio dell'applicazione...", "success", 1500);
      setTimeout(() => {
        window.location.reload();
      }, 1500);
    };

    const btnResetSettings = document.getElementById('btn-reset-settings');
    if (btnResetSettings) {
      btnResetSettings.onclick = function() {
        localStorage.removeItem('beautri_firebase_config');
        localStorage.removeItem('beautri_firebase_enabled');
        showToast("Configurazione Ripristinata", "Riavvio in corso con le chiavi predefinite...", "success", 1500);
        setTimeout(() => {
          window.location.reload();
        }, 1500);
      };
    }

    // ═══════════════════════════════════════
    // SEZIONE INTEGRATA: SCHEDA INTERNA (QUESTIONARIO)
    // ═══════════════════════════════════════

    // Domande
    const Q_CONOSCITIVA = [
      { id:1, sec:'Fase Conoscitiva', q:'Qual è il tuo nome?', type:'name' },
      { id:2, sec:'Fase Conoscitiva', q:'Sesso', type:'radio', opts:['Maschio','Femmina'] },
      { id:3, sec:'Fase Conoscitiva', q:'Età', type:'radio-grid2', opts:['0–10 anni','10–20 anni','20–30 anni','30–40 anni','40–50 anni','50–60 anni','> 60 anni'] },
      { id:4, sec:'Fase Conoscitiva', q:'Altezza', type:'radio-grid3', opts:['< 150 cm','150–160 cm','160–170 cm','170–180 cm','180–190 cm','> 190 cm'] },
      { id:5, sec:'Fase Conoscitiva', q:'Peso', type:'radio-grid3', opts:['< 50 kg','50–60 kg','60–70 kg','70–80 kg','80–90 kg','90–100 kg','> 100 kg'] },
      { id:6, sec:'Fase Conoscitiva', q:'Anamnesi personale', type:'check-other', opts:['Attività sportiva'] },
      { id:7, sec:'Fase Conoscitiva', q:'Quante volte lavi i capelli a settimana?', type:'radio', opts:['Tutti i giorni e spesso 2 volte al giorno','Tutti i giorni','Una volta ogni 2 giorni','2 volte a settimana','Una volta a settimana'] },
      { id:8, sec:'Fase Conoscitiva', q:'Quando hai lavato l\'ultima volta i capelli?', type:'radio-grid2', opts:['Oggi','Ieri','2 giorni fa','Più di 2 giorni fa'] },
      { id:9, sec:'Fase Conoscitiva', q:'Che prodotti utilizzi di solito?', type:'radio', opts:['Prodotti generici comprati al supermercato','Prodotti specifici comprati in farmacia','Prodotti specifici comprati in salone / negozi specializzati'] }
    ];

    const Q_INDAGINE = [
      { id:10, sec:'Fase di Indagine', q:'Esigenza / causa', type:'check-other', opts:['Problemi fisici negli ultimi anni','Operazioni','Diete'] },
      { id:11, sec:'Fase di Indagine', q:'Valori ematici', type:'check-other', opts:['Analisi del sangue','Ferro'] },
      { id:12, sec:'Fase di Indagine', q:'Lamenti forfora e/o capelli grassi?', type:'radio', opts:['Sì','No'] },
      { id:13, sec:'Fase di Indagine', q:'Ti capita di trovare tracce di forfora sui vestiti o adese al cuoio capelluto?', type:'radio', opts:['Sì','No'] },
      { id:14, sec:'Fase di Indagine', q:'Percepisci la sensazione di prurito sul cuoio capelluto?', type:'radio-grid2', opts:['Sì','No','Lieve','Intenso'] },
      { id:15, sec:'Fase di Indagine', q:'Percepisci un fastidio o un dolore alla base dei capelli?', type:'radio', opts:['Sì','No'] },
      { id:16, sec:'Fase di Indagine', q:'La tua sudorazione è eccessiva?', type:'radio-grid3', opts:['Intensa','Normale','Leggera'] },
      { id:17, sec:'Fase di Indagine', q:'Quante ore dormi di solito?', type:'radio', opts:['Meno di 6 ore','Tra le 6 e le 8 ore','Più di 8 ore al giorno'] },
      { id:18, sec:'Fase di Indagine', q:'Com\'è la qualità del sonno? (1 = pessima — 10 = ottima)', type:'scale' },
      { id:19, sec:'Fase di Indagine', q:'Ti alzi riposato/a?', type:'radio-grid3', opts:['Sì','Poco','No'] },
      { id:20, sec:'Fase di Indagine', q:'Hai difficoltà ad addormentarti?', type:'radio-grid3', opts:['Sì','No','Abbastanza'] },
      { id:21, sec:'Fase di Indagine', q:'Ti svegli di continuo?', type:'radio-grid3', opts:['Sì','No','Abbastanza'] },
      { id:22, sec:'Fase di Indagine', q:'Hai il sonno leggero?', type:'radio-grid3', opts:['Sì','No','Abbastanza'] },
      { id:23, sec:'Fase di Indagine', q:'Ti senti stressato/a?', type:'radio-grid3', opts:['Sì','No','Abbastanza'] },
      { id:24, sec:'Fase di Indagine', q:'Il tuo lavoro ti mette a dura prova mentalmente e fisicamente? (es. turni di notte)', type:'radio-grid3', opts:['Sì','No','Abbastanza'] },
      { id:25, sec:'Fase di Indagine', q:'Sei una persona che pensa molto?', type:'radio-grid3', opts:['Sì','No','Abbastanza'] },
      { id:26, sec:'Fase di Indagine', q:'Rifletti molto su qualsiasi cosa, sia di giorno che di notte?', type:'radio-grid3', opts:['Sì','No','Abbastanza'] },
      { id:27, sec:'Fase di Indagine', q:'Hai particolari disturbi gastrointestinali?', type:'radio-grid3', opts:['Sì','No','Abbastanza'] }
    ];

    const Q_UOMO = [
      { id:28, sec:'Uomo Giovane', q:'Tuo padre ha perso i capelli?', type:'check-other', opts:['Sì','No'] },
      { id:29, sec:'Uomo Giovane', q:'Tua madre ha perso i capelli?', type:'check-other', opts:['Sì','No'] },
      { id:30, sec:'Uomo Giovane', q:'Il nonno, padre di tua madre, ha perso i capelli?', type:'check-other', opts:['Sì','No','In parte Sì'] },
      { id:31, sec:'Uomo Giovane', q:'A che ora vai a dormire?', type:'radio', opts:['Quasi sempre prima delle 24:00','A volte vado a letto dopo le 24:00','Spesso vado a letto dopo le 24:00'] },
      { id:32, sec:'Uomo Giovane', q:'Giudichi i tuoi capelli grassi?', type:'radio-grid3', opts:['Sì','No','A volte'] },
      { id:33, sec:'Uomo Giovane', q:'Ti vedi diradato?', type:'check-other', opts:['Sì','No'] }
    ];

    const Q_DONNA = [
      { id:34, sec:'Donna Giovane', q:'Hai mai riscontrato carenze di ferritina, vitamina D, anemie o disturbi della tiroide?', type:'check-other', opts:['Sì','No'] },
      { id:35, sec:'Donna Giovane', q:'Usi la pillola?', type:'radio', opts:['Sì','No'] },
      { id:36, sec:'Donna Giovane', q:'Se NON usi la pillola, le mestruazioni sono regolari?', type:'radio', opts:['Sì','No'] },
      { id:37, sec:'Donna Giovane', q:'Come giudichi il tuo umore?', type:'radio', opts:['Sono spesso triste o nervosa','A volte sono nervosa e stanca','Non riesco a dormire','Mi sento bene','Non mi sento bene'] },
      { id:38, sec:'Donna Giovane', q:'Fai spesso servizi di stiratura / permanente, colorazione / schiariture?', type:'radio-grid3', opts:['Spesso','A volte','Mai'] },
      { id:39, sec:'Donna Giovane', q:'I capelli ti sembrano secchi, spenti o che manchino di luminosità?', type:'radio', opts:['Sì','No'] },
      { id:40, sec:'Donna Giovane', q:'I capelli ti sembrano che manchino di volume?', type:'radio', opts:['Sì','No'] },
      { id:41, sec:'Donna Giovane', q:'Ti vedi diradata?', type:'check-other', opts:['Sì','No'] }
    ];

    const Q_MAMMA = [
      { id:42, sec:'Neo Mamma', q:'Da quanto hai partorito?', type:'radio-grid3', opts:['Da 3 mesi','Da 6 mesi','Da più di un anno'] },
      { id:43, sec:'Neo Mamma', q:'Hai riscontrato in gravidanza o dopo il parto carenze di ferritina, vitamina D, anemie, acido folico, vitamina B12 o disturbi della tiroide?', type:'check-other', opts:['Sì','No'] },
      { id:44, sec:'Neo Mamma', q:'Stai allattando?', type:'radio', opts:['Sì','No'] },
      { id:45, sec:'Neo Mamma', q:'Fai spesso servizi di stiratura / permanente, colorazione / schiariture?', type:'radio-grid3', opts:['Spesso','A volte','Mai'] },
      { id:46, sec:'Neo Mamma', q:'I capelli ti sembrano secchi, spenti o che manchino di luminosità?', type:'radio', opts:['Sì','No'] },
      { id:47, sec:'Neo Mamma', q:'I capelli ti sembrano che manchino di volume?', type:'radio', opts:['Sì','No'] }
    ];

    const Q_MENOPAUSA = [
      { id:48, sec:'Donna Mezza Età', q:'Hai problemi di salute?', type:'check-other', opts:['Sì','No'] },
      { id:49, sec:'Donna Mezza Età', q:'Hai mai riscontrato carenze di ferritina, vitamina D, anemie o disturbi della tiroide?', type:'check-other', opts:['Sì','No'] },
      { id:50, sec:'Donna Mezza Età', q:'Ti fanno male i capelli o la cute?', type:'radio', opts:['Sì','No'] },
      { id:51, sec:'Donna Mezza Età', q:'Lavando la testa cadono tanti capelli?', type:'radio', opts:['Sì','No'] },
      { id:52, sec:'Donna Mezza Età', q:'Com\'è il tuo umore?', type:'radio', opts:['Sono spesso triste o nervosa','A volte sono nervosa e stanca','Non riesco a dormire','Mi sento bene','Non mi sento bene'] },
      { id:53, sec:'Donna Mezza Età', q:'Ti vedi diradata?', type:'check-other', opts:['Sì','No'] },
      { id:54, sec:'Donna Mezza Età', q:'Fai spesso servizi di stiratura / permanente, colorazione / schiariture?', type:'radio-grid3', opts:['Spesso','A volte','Mai'] },
      { id:55, sec:'Donna Mezza Età', q:'I capelli ti sembrano secchi, spenti o che manchino di luminosità?', type:'radio', opts:['Sì','No'] },
      { id:56, sec:'Donna Mezza Età', q:'I capelli ti sembrano che manchino di volume?', type:'radio', opts:['Sì','No'] }
    ];

    const Q_UOMOMEZZA = [
      { id:60, sec:'Uomo Mezza Età', q:'Quando hai iniziato a notare il diradamento?', type:'radio', opts:['Tra i 18 e i 30 anni','Tra i 30 e i 45 anni','Tra i 45 e i 60 anni'] },
      { id:61, sec:'Uomo Mezza Età', q:'Hai fatto qualcosa in merito?', type:'radio', opts:['Sì','No'] },
      { id:62, sec:'Uomo Mezza Età', q:'Quanto ti è pesata questa situazione?', type:'radio-grid3', opts:['Tanto','Poco','Non mi creo problemi'] },
      { id:63, sec:'Uomo Mezza Età', q:'Quanto lo stress ha influenzato la tua vita?', type:'radio-grid3', opts:['Pochissimo','Tantissimo','Non saprei'] },
      { id:64, sec:'Uomo Mezza Età', q:'Giudichi i tuoi capelli grassi?', type:'radio-grid3', opts:['Sì','No','A volte'] },
      { id:65, sec:'Uomo Mezza Età', q:'Ti vedi diradato?', type:'check-other', opts:['Sì','No'] }
    ];

    const Q_CHEMIO = [
      { id:70, sec:'Percorso Chemioterapico', q:'Come è cambiato il tuo capello durante il percorso?', type:'radio', opts:['Li ho persi tutti','Sono deboli','Si sono diradati parecchio','Ancora uguali'] },
      { id:71, sec:'Percorso Chemioterapico', q:'Il tuo cuoio capelluto ha subito cambiamenti?', type:'check-other', opts:['Sì','No','In parte'] },
      { id:72, sec:'Percorso Chemioterapico', q:'Quale è la cosa che più ti crea disagio e difficoltà?', type:'check-other', opts:['Avere la testa senza capelli','Non sapere come comportarmi in merito','Il calore ed il prurito che ho sul cuoio capelluto'] },
      { id:73, sec:'Percorso Chemioterapico', q:'Oltre alla chemioterapia, che farmaci stai assumendo?', type:'textarea' },
      { id:74, sec:'Percorso Chemioterapico', q:'Cosa ha accompagnato il tuo percorso?', type:'check-other', opts:['Ho fatto intervento','Devo fare intervento','Radioterapia','Menopausa indotta'] }
    ];

    const Q_VISIVA = [
      { id:100, sec:'Fase Visiva e Tattile', q:'Scala di Hamilton-Norwood — calvizie maschile', type:'norwood' },
      { id:101, sec:'Fase Visiva e Tattile', q:'Scala di Ludwig — diradamento femminile', type:'ludwig' },
      { id:102, sec:'Fase Visiva e Tattile', q:'Osservazioni con Proscope (ingrandimento 200X)', type:'textarea' },
      { id:103, sec:'Fase Visiva e Tattile', q:'Gravità in relazione all\'età', type:'matrix-gravity' },
      { id:104, sec:'Fase Visiva e Tattile', q:'Caduta — tipo e entità', type:'radio', opts:['Assente','Lieve (< 50 capelli/giorno)','Moderata (50–100 capelli/giorno)','Intensa (> 100 capelli/giorno)'] },
      { id:105, sec:'Fase Visiva e Tattile', q:'Zone colpite', type:'check-other', opts:['Frontale','Tempie','Vertice / Corona','Occipitale','Laterale sinistra','Laterale destra','Diffusa'] },
      { id:106, sec:'Fase Visiva e Tattile', q:'Cuoio capelluto — aspetto lipidico', type:'radio-grid3', opts:['Secco','Normale','Grasso'] },
      { id:107, sec:'Fase Visiva e Tattile', q:'Cuoio capelluto — spessore', type:'radio-grid3', opts:['Sottile','Normale','Spesso'] },
      { id:108, sec:'Fase Visiva e Tattile', q:'Cuoio capelluto — tensione', type:'radio-grid3', opts:['Bassa','Normale','Alta'] },
      { id:109, sec:'Fase Visiva e Tattile', q:'Cuoio capelluto — colore', type:'radio-grid3', opts:['Rosa (normale)','Arrossato','Pallido'] },
      { id:110, sec:'Fase Visiva e Tattile', q:'Forfora — tipo', type:'radio', opts:['Assente','Pitiriasi secca','Pitiriasi grassa','Squame aderenti'] },
      { id:111, sec:'Fase Visiva e Tattile', q:'Prurito — intensità', type:'radio-grid2', opts:['Assente','Lieve','Moderato','Intenso'] },
      { id:112, sec:'Fase Visiva e Tattile', q:'Odore del cuoio capelluto', type:'radio-grid3', opts:['Assente','Lieve','Intenso'] },
      { id:113, sec:'Fase Visiva e Tattile', q:'Sudorazione', type:'radio-grid3', opts:['Scarsa','Normale','Eccessiva'] },
      { id:114, sec:'Fase Visiva e Tattile', q:'Caratteristiche dei capelli', type:'check-other', opts:['Secchi','Grassi','Fragili','Spenti','Privi di volume','Con doppie punte','Trattati chimicamente'] },
      { id:115, sec:'Fase Visiva e Tattile', q:'Tipo di incidenza', type:'incidenze-visive' },
      { id:116, sec:'Fase Visiva e Tattile', q:'Patologie riscontrate', type:'patologie-check' },
      { id:117, sec:'Fase Visiva e Tattile', q:'Tipo di incidenze — dettaglio', type:'incidenze-tabella' },
      { id:118, sec:'Fase Visiva e Tattile', q:'Note finali', type:'textarea' }
    ];

    // Stato del questionario
    let S = {
      step: 'conoscitiva',
      qIdx: 0,
      casoTipo: null,
      answers: {},
      checkAns: {},
      otherTxt: {},
      gravity: {},
      incidenze: new Set(),
      incidenzeTab: new Set(),
    };

    function getActiveQuestions() {
      switch(S.step) {
        case 'conoscitiva': return Q_CONOSCITIVA;
        case 'indagine': return Q_INDAGINE;
        case 'caso':
          if (S.casoTipo === 'uomo') return Q_UOMO;
          if (S.casoTipo === 'donna') return Q_DONNA;
          if (S.casoTipo === 'mamma') return Q_MAMMA;
          if (S.casoTipo === 'menopausa') return Q_MENOPAUSA;
          if (S.casoTipo === 'uomomezza') return Q_UOMOMEZZA;
          if (S.casoTipo === 'chemio') return Q_CHEMIO;
          return [];
        case 'visiva':
          if (S.casoTipo === 'uomo' || S.casoTipo === 'uomomezza') return Q_VISIVA.filter(q => q.id !== 101);
          if (S.casoTipo === 'chemio') return Q_VISIVA.filter(q => q.id !== 101 && q.id !== 100);
          if (S.casoTipo === 'donna' || S.casoTipo === 'mamma' || S.casoTipo === 'menopausa') return Q_VISIVA.filter(q => q.id !== 100);
          return Q_VISIVA;
        default: return [];
      }
    }

    function cur() {
      const qs = getActiveQuestions();
      return qs[S.qIdx] || null;
    }

    function getCasoLength() {
      if (S.casoTipo === 'uomo') return Q_UOMO.length;
      if (S.casoTipo === 'donna') return Q_DONNA.length;
      if (S.casoTipo === 'mamma') return Q_MAMMA.length;
      if (S.casoTipo === 'menopausa') return Q_MENOPAUSA.length;
      if (S.casoTipo === 'uomomezza') return Q_UOMOMEZZA.length;
      if (S.casoTipo === 'chemio') return Q_CHEMIO.length;
      return 6;
    }

    function getVisivaLength() {
      if (S.casoTipo === 'uomo' || S.casoTipo === 'uomomezza') return Q_VISIVA.length - 1;
      if (S.casoTipo === 'chemio') return Q_VISIVA.length - 2;
      if (S.casoTipo === 'donna' || S.casoTipo === 'mamma' || S.casoTipo === 'menopausa') return Q_VISIVA.length - 1;
      return Q_VISIVA.length;
    }

    function globalProgress() {
      let done = 0;
      let casoLen = S.casoTipo ? getCasoLength() : 6;
      let visivaLen = getVisivaLength();
      
      if (S.step === 'conoscitiva') done = S.qIdx;
      else if (S.step === 'indagine') done = Q_CONOSCITIVA.length + S.qIdx;
      else if (S.step === 'selector') done = Q_CONOSCITIVA.length + Q_INDAGINE.length;
      else if (S.step === 'caso') done = Q_CONOSCITIVA.length + Q_INDAGINE.length + 1 + S.qIdx;
      else if (S.step === 'visiva') done = Q_CONOSCITIVA.length + Q_INDAGINE.length + 1 + casoLen + S.qIdx;
      else if (S.step === 'done') return 'Completato';
      
      const total = Q_CONOSCITIVA.length + Q_INDAGINE.length + 1 + casoLen + visivaLen;
      return (done + 1) + ' / ' + total;
    }

    function renderTimeline() {
      const tl = document.getElementById('si-timeline');
      if (!tl) return;
      
      let casoLabel = 'Caso';
      let casoIcon = '3';
      if (S.casoTipo === 'uomo') { casoLabel = 'Uomo'; casoIcon = '👨'; }
      else if (S.casoTipo === 'donna') { casoLabel = 'Donna'; casoIcon = '👩'; }
      else if (S.casoTipo === 'mamma') { casoLabel = 'Mamma'; casoIcon = '🤱'; }
      else if (S.casoTipo === 'menopausa') { casoLabel = 'Menopausa'; casoIcon = '👩‍🦳'; }
      else if (S.casoTipo === 'uomomezza') { casoLabel = 'Uomo Mezza'; casoIcon = '🧔'; }
      else if (S.casoTipo === 'chemio') { casoLabel = 'Chemio'; casoIcon = '🎗️'; }
      
      const phases = [
        { label: 'Conoscitiva', icon: '1', active: S.step === 'conoscitiva' },
        { label: 'Indagine', icon: '2', active: S.step === 'indagine' },
        { label: casoLabel, icon: casoIcon, active: S.step === 'selector' || S.step === 'caso' },
        { label: 'Visiva', icon: '4', active: S.step === 'visiva' },
        { label: 'Fine', icon: '✓', active: S.step === 'done' },
      ];
      
      let currentIdx = phases.findIndex(p => p.active);
      let done = 0;
      let casoLen = S.casoTipo ? getCasoLength() : 6;
      let visivaLen = getVisivaLength();
      
      if (S.step === 'conoscitiva') done = S.qIdx;
      else if (S.step === 'indagine') done = Q_CONOSCITIVA.length + S.qIdx;
      else if (S.step === 'selector') done = Q_CONOSCITIVA.length + Q_INDAGINE.length;
      else if (S.step === 'caso') done = Q_CONOSCITIVA.length + Q_INDAGINE.length + 1 + S.qIdx;
      else if (S.step === 'visiva') done = Q_CONOSCITIVA.length + Q_INDAGINE.length + 1 + casoLen + S.qIdx;
      else if (S.step === 'done') done = Q_CONOSCITIVA.length + Q_INDAGINE.length + 1 + casoLen + visivaLen;
      
      const total = Q_CONOSCITIVA.length + Q_INDAGINE.length + 1 + casoLen + visivaLen;
      const progressPercent = Math.min(100, Math.max(0, (done / total) * 100));
      
      let html = `<div class="tl-progress-bg"><div class="tl-progress-fill" style="width: ${progressPercent}%"></div></div>`;
      html += `<div class="tl-steps">`;
      phases.forEach((p, i) => {
        let cls = 'tl-item';
        if (i < currentIdx) cls += ' done';
        if (i === currentIdx) cls += ' active';
        
        let iconContent = p.icon;
        if (i < currentIdx && p.icon !== '✓' && !['👨','👩','🤱','👩‍🦳','🧔','🎗️'].includes(p.icon)) {
          iconContent = '✓';
        }
        
        html += `<div class="${cls}"><div class="tl-dot">${iconContent}</div><div class="tl-lbl">${p.label}</div></div>`;
      });
      html += `</div>`;
      tl.innerHTML = html;
    }

    function initQuestionnaire() {
      renderQuestionnaire();
    }

    function renderQuestionnaire() {
      renderTimeline();
      
      const main = document.getElementById('si-question-container');
      const btnBack = document.getElementById('si-btn-back');
      const btnNext = document.getElementById('si-btn-next');
      const stepProgress = document.getElementById('si-step-progress');
      
      if (!main) return;
      
      stepProgress.textContent = globalProgress();
      btnBack.disabled = (S.step === 'conoscitiva' && S.qIdx === 0);
      
      if (S.step === 'done') {
        btnNext.style.display = 'none';
        renderDone(main);
        return;
      }
      
      btnNext.style.display = '';
      
      if (S.step === 'selector') {
        btnNext.style.display = 'none';
        renderSelector(main);
        return;
      }
      
      const q = cur();
      if (!q) return;
      
      let html = `<div class="sec-badge" style="margin-bottom: 12px; margin-top: 10px;">${q.sec}</div>
      <div class="q-card">
        <div class="q-num">Domanda ${q.id}</div>
        <div class="q-text" style="font-size: 17px; font-weight: 700; color: var(--dark); margin-bottom: 16px;">${q.q}</div>`;
      html += renderInput(q);
      html += `</div>`;
      main.innerHTML = html;
    }

    function renderSelector(main) {
      main.innerHTML = `
      <div class="sec-badge" style="margin-bottom: 12px; margin-top: 10px;">Seleziona Caso Specifico</div>
      <div class="q-card">
        <div class="q-text" style="font-size: 16px; font-weight: 700; margin-bottom: 20px;">Seleziona il caso specifico per questo cliente:</div>
        <div class="caso-selector">
          <button type="button" class="caso-btn uomo" onclick="siSelectCaso('uomo')">
            <div class="caso-icon">👨</div>
            <div class="caso-label">Uomo Giovane</div>
          </button>
          <button type="button" class="caso-btn donna" onclick="siSelectCaso('donna')">
            <div class="caso-icon">👩</div>
            <div class="caso-label">Donna Giovane</div>
          </button>
          <button type="button" class="caso-btn mamma" onclick="siSelectCaso('mamma')">
            <div class="caso-icon">🤱</div>
            <div class="caso-label">Neo Mamma</div>
          </button>
          <button type="button" class="caso-btn menopausa" onclick="siSelectCaso('menopausa')">
            <div class="caso-icon">👩‍🦳</div>
            <div class="caso-label">Donna Mezza Età</div>
          </button>
          <button type="button" class="caso-btn uomomezza" onclick="siSelectCaso('uomomezza')">
            <div class="caso-icon">🧔</div>
            <div class="caso-label">Uomo di Mezza Età</div>
          </button>
          <button type="button" class="caso-btn chemio" onclick="siSelectCaso('chemio')">
            <div class="caso-icon">🎗️</div>
            <div class="caso-label">Percorso Chemioterapico</div>
          </button>
        </div>
      </div>`;
    }

    function renderInput(q) {
      switch (q.type) {
        case 'name':            return rName(q);
        case 'radio':           return rRadioList(q);
        case 'radio-grid2':     return rRadioGrid(q, 2);
        case 'radio-grid3':     return rRadioGrid(q, 3);
        case 'check-other':     return rCheckOther(q);
        case 'scale':           return rScale(q);
        case 'textarea':        return rTextarea(q);
        case 'matrix-gravity':  return rMatrixGravity();
        case 'matrix-incidenze':return rMatrixIncidenze();
        case 'incidenze-visive':return rIncidenze();
        case 'patologie-check': return rPatologie();
        case 'incidenze-tabella':return rIncidenzeTabella();
        case 'norwood':         return rNorwood(q);
        case 'ludwig':          return rLudwig(q);
        default: return '';
      }
    }

    function rName(q) {
      const first = S.answers[q.id + '_first'] || '';
      const last  = S.answers[q.id + '_last']  || '';
      return `<div class="name-row">
        <div class="inp-group"><label>Nome</label><input type="text" value="${first}" placeholder="Nome" oninput="siSetAnswer('${q.id}_first',this.value)"></div>
        <div class="inp-group"><label>Cognome</label><input type="text" value="${last}" placeholder="Cognome" oninput="siSetAnswer('${q.id}_last',this.value)"></div>
      </div>`;
    }

    function rRadioList(q) {
      return '<div class="opts">' + q.opts.map(o => {
        const sel = S.answers[q.id] === o ? ' sel' : '';
        const col = optColorClass(o);
        return `<button type="button" class="opt${sel}${col}" onclick="siPickR(${q.id},'${escQ(o)}')"><span class="opt-radio"></span>${o}</button>`;
      }).join('') + '</div>';
    }

    function rRadioGrid(q, cols) {
      const cls = cols === 3 ? 'opts-grid3' : 'opts-grid2';
      return '<div class="' + cls + '">' + q.opts.map(o => {
        const sel = S.answers[q.id] === o ? ' sel' : '';
        const col = optColorClass(o);
        return `<button type="button" class="opt${sel}${col}" onclick="siPickR(${q.id},'${escQ(o)}')"><span class="opt-radio"></span>${o}</button>`;
      }).join('') + '</div>';
    }

    function rCheckOther(q) {
      const set   = S.checkAns[q.id] || new Set();
      const other = S.otherTxt[q.id] || '';
      let html = '<div class="opts">';
      q.opts.forEach(o => {
        const sel = set.has(o) ? ' sel' : '';
        const col = optColorClass(o);
        html += `<button type="button" class="opt${sel}${col}" onclick="siToggleC(${q.id},'${escQ(o)}')"><span class="opt-check"></span>${o}</button>`;
      });
      html += '</div>';
      html += `<div class="other-row"><span class="other-lbl">Altro:</span><input class="other-inp" type="text" value="${other}" placeholder="Specifica…" oninput="siSetOtherTxt('${q.id}',this.value)"></div>`;
      return html;
    }

    function rScale(q) {
      const val = S.answers[q.id];
      let btns = '';
      for (let i = 1; i <= 10; i++) {
        const sel = val == i ? ' sel' : '';
        btns += `<button type="button" class="scale-btn${sel}" onclick="siPickS(${q.id},${i})">${i}</button>`;
      }
      return `<div class="scale-wrap">
        <div class="scale-ends"><span>Pessima</span><span>Ottima</span></div>
        <div class="scale-btns">${btns}</div>
      </div>`;
    }

    function rTextarea(q) {
      const val = S.answers[q.id] || '';
      return `<textarea placeholder="Scrivi qui…" oninput="siSetAnswer('${q.id}',this.value)">${val}</textarea>`;
    }

    function rMatrixGravity() {
      const zones = ['Attaccatura frontale','Tempie','Vertice / Corona','Zona occipitale','Laterale sinistra','Laterale destra'];
      const cols  = ['1','2','3','4','5'];
      let html = '<div class="mx-scroll"><table class="mx-table"><thead><tr><th>Zona</th>';
      cols.forEach(c => html += `<th>${c}</th>`);
      html += '</tr></thead><tbody>';
      zones.forEach(z => {
        html += `<tr><td>${z}</td>`;
        cols.forEach((c, ci) => {
          const sel = S.gravity[z] === ci ? ' sel' : '';
          html += `<td><div class="mx-dot${sel}" onclick="siPickGrav('${escQ(z)}',${ci})"></div></td>`;
        });
        html += '</tr>';
      });
      html += '</tbody></table></div>';
      return html;
    }

    const INCIDENZE_TIPI = [
      { tipo:'Digestiva',    img:'img/incidenza-digestiva.png' },
      { tipo:'Nervosa',      img:'img/incidenza-nervosa.png' },
      { tipo:'Fisica',       img:'img/incidenza-fisica.png' },
      { tipo:'Psicofisica',  img:'img/incidenza-psicofisica.png' },
    ];

    function rIncidenze() {
      let html = '<div class="clinical-grid incidenze-grid">';
      INCIDENZE_TIPI.forEach(i => {
        const sel = S.answers['incid_tipo'] === i.tipo ? ' sel' : '';
        html += `<div class="clinical-item${sel}" onclick="siPickIncidTipo('${escQ(i.tipo)}')">
          <img src="${i.img}" alt="${i.tipo}" style="width: 100%; height: auto; border-radius: 4px; display: block;" referrerPolicy="no-referrer" />
          <div class="ci-stage">${i.tipo}</div>
        </div>`;
      });
      html += '</div>';
      return html;
    }

    function rPatologie() {
      const types = [
        'Alopecia androgenetica','Alopecia areata','Alopecia da trazione',
        'Telogen effluvium','Anagen effluvium','Dermatite seborroica',
        'Pitiriasi','Psoriasi del cuoio capelluto','Tricotillomania'
      ];
      let html = '<div class="opts">';
      types.forEach(t => {
        const sel = S.incidenze.has(t) ? ' sel' : '';
        html += `<button type="button" class="opt${sel}" onclick="siToggleI('${escQ(t)}')"><span class="opt-check"></span>${t}</button>`;
      });
      html += '</div>';
      const other = S.otherTxt['incid'] || '';
      html += `<div class="other-row"><span class="other-lbl">Altro:</span><input class="other-inp" type="text" value="${other}" placeholder="Specifica…" oninput="siSetOtherTxt('incid',this.value)"></div>`;
      return html;
    }

    function rMatrixIncidenze() {
      return rIncidenze() + rPatologie();
    }

    const INCIDENZE_DETTAGLIO = [
      { label: 'Vertice posteriore', col: 'rosso' },
      { label: 'Generalmente diffuso', col: 'blu' },
      { label: 'Cuoio capelluto iperlipidico', col: 'rosso' },
      { label: 'Cuoio capelluto sottile', col: 'blu' },
      { label: 'Cuoio capelluto spesso', col: 'rosso' },
      { label: 'Cuoio capelluto grigiastro', col: 'blu' },
      { label: 'Cuoio capelluto mobile', col: 'rosso' },
      { label: 'Localizzazione del prurito zona superiore', col: 'blu' },
      { label: 'Cuoio capelluto rosato', col: 'rosso' },
      { label: 'Odore cuoio capelluto ammoniacale', col: 'blu' },
      { label: 'Forfora grassa', col: 'rosso' },
      { label: 'Sudorazione intensa', col: 'blu' },
      { label: 'Odore cuoio capelluto rancido', col: 'rosso' },
      { label: 'Capelli fini', col: 'blu' },
      { label: 'Capelli grossi', col: 'rosso' },
    ];

    function rIncidenzeTabella() {
      if (!S.incidenzeTab) S.incidenzeTab = new Set();
      
      let html = '<div class="incidenze-tab-grid">';
      
      // Colonna BLU
      html += '<div class="incidenze-col incidenze-col-blu">';
      html += '<div class="incidenze-col-header blu">Incidenza Blu</div>';
      INCIDENZE_DETTAGLIO.filter(i => i.col === 'blu').forEach(i => {
        const sel = S.incidenzeTab.has(i.label) ? ' sel' : '';
        html += `<button type="button" class="incidenze-item blu${sel}" onclick="siToggleIncidTab('${escQ(i.label)}')">
          <span class="incidenze-dot"></span>${i.label}
        </button>`;
      });
      html += '</div>';
      
      // Colonna ROSSA
      html += '<div class="incidenze-col incidenze-col-rosso">';
      html += '<div class="incidenze-col-header rosso">Incidenza Rossa</div>';
      INCIDENZE_DETTAGLIO.filter(i => i.col === 'rosso').forEach(i => {
        const sel = S.incidenzeTab.has(i.label) ? ' sel' : '';
        html += `<button type="button" class="incidenze-item rosso${sel}" onclick="siToggleIncidTab('${escQ(i.label)}')">
          <span class="incidenze-dot"></span>${i.label}
        </button>`;
      });
      html += '</div>';
      
      html += '</div>';
      return html;
    }

    const NORWOOD_STAGES = [
      { stage:'I',    img:'img/norwood-1.png' },
      { stage:'II',   img:'img/norwood-2.png' },
      { stage:'III',  img:'img/norwood-3.png' },
      { stage:'IIIv', img:'img/norwood-3v.png' },
      { stage:'IV',   img:'img/norwood-4.png' },
      { stage:'IVa',  img:'img/norwood-4a.png' },
      { stage:'V',    img:'img/norwood-5.png' },
      { stage:'Va',   img:'img/norwood-5a.png' },
      { stage:'VI',   img:'img/norwood-6.png' },
      { stage:'VII',  img:'img/norwood-7.png' },
      { stage:'VIIa', img:'img/norwood-7a.png' },
    ];

    function rNorwood(q) {
      let html = '<div class="clinical-grid">';
      NORWOOD_STAGES.forEach(s => {
        const sel = S.answers[q.id] === s.stage ? ' sel' : '';
        html += `<div class="clinical-item${sel}" onclick="siPickR(${q.id},'${escQ(s.stage)}')">
          <img src="${s.img}" alt="Stadio ${s.stage}" style="width: 100%; height: auto; border-radius: 4px; display: block;" referrerPolicy="no-referrer" />
        </div>`;
      });
      html += '</div>';
      return html;
    }

    const LUDWIG_STAGES = [
      { stage:'I',   label:'Grado I',   img:'img/ludwig-1.png' },
      { stage:'II',  label:'Grado II',  img:'img/ludwig-2.png' },
      { stage:'III', label:'Grado III', img:'img/ludwig-3.png' },
    ];

    function rLudwig(q) {
      let html = '<div class="clinical-grid ludwig-grid">';
      LUDWIG_STAGES.forEach(s => {
        const sel = S.answers[q.id] === s.stage ? ' sel' : '';
        html += `<div class="clinical-item${sel}" onclick="siPickR(${q.id},'${escQ(s.stage)}')">
          <img src="${s.img}" alt="${s.label}" style="width: 100%; height: auto; border-radius: 4px; display: block;" referrerPolicy="no-referrer" />
          <div class="ci-stage">${s.label}</div>
        </div>`;
      });
      html += '</div>';
      return html;
    }

    function renderDone(main) {
      const name = (S.answers['1_first'] || '') + ' ' + (S.answers['1_last'] || '');
      const display = name.trim() ? name.trim() : null;
      main.innerHTML = `
      <div class="done-card">
        <div class="done-icon">✓</div>
        <h2>Scheda completata!</h2>
        <p>${display ? 'Grazie <strong>' + display + '</strong>.<br>' : ''}La scheda tricologica è stata compilata con successo ed è in fase di caricamento.</p>
      </div>`;
    }

    // Actions & Event handlers
    function siGoBack() {
      if (S.step === 'conoscitiva' && S.qIdx > 0) {
        S.qIdx--;
      } else if (S.step === 'indagine' && S.qIdx > 0) {
        S.qIdx--;
      } else if (S.step === 'indagine' && S.qIdx === 0) {
        S.step = 'conoscitiva';
        S.qIdx = Q_CONOSCITIVA.length - 1;
      } else if (S.step === 'selector') {
        S.step = 'indagine';
        S.qIdx = Q_INDAGINE.length - 1;
      } else if (S.step === 'caso' && S.qIdx > 0) {
        S.qIdx--;
      } else if (S.step === 'caso' && S.qIdx === 0) {
        S.step = 'selector';
        S.casoTipo = null;
      } else if (S.step === 'visiva' && S.qIdx > 0) {
        S.qIdx--;
      } else if (S.step === 'visiva' && S.qIdx === 0) {
        S.step = 'caso';
        S.qIdx = getActiveQuestions().length - 1;
      }
      renderQuestionnaire();
    }

    function siGoNext() {
      const qs = getActiveQuestions();
      
      if (S.step === 'conoscitiva') {
        if (S.qIdx === 0) {
          const first = S.answers['1_first'] || '';
          const last  = S.answers['1_last']  || '';
          if (!first.trim() || !last.trim()) {
            alert('Inserisci sia il nome che il cognome per continuare.');
            return;
          }
        }
        
        if (S.qIdx < qs.length - 1) {
          S.qIdx++;
        } else {
          S.step = 'indagine';
          S.qIdx = 0;
        }
      } else if (S.step === 'indagine') {
        if (S.qIdx < qs.length - 1) {
          S.qIdx++;
        } else {
          S.step = 'selector';
        }
      } else if (S.step === 'caso') {
        if (S.qIdx < qs.length - 1) {
          S.qIdx++;
        } else {
          S.step = 'visiva';
          S.qIdx = 0;
        }
      } else if (S.step === 'visiva') {
        if (S.qIdx < qs.length - 1) {
          S.qIdx++;
        } else {
          siSaveAndUpload();
          S.step = 'done';
        }
      }
      renderQuestionnaire();
    }

    function siSelectCaso(tipo) {
      S.casoTipo = tipo;
      S.step = 'caso';
      S.qIdx = 0;
      renderQuestionnaire();
    }

    function siPickR(id, val) {
      S.answers[id] = val;
      renderQuestionnaire();
    }
    function siPickS(id, val) {
      S.answers[id] = val;
      renderQuestionnaire();
    }
    function siToggleC(id, val) {
      if (!S.checkAns[id]) S.checkAns[id] = new Set();
      if (S.checkAns[id].has(val)) S.checkAns[id].delete(val);
      else S.checkAns[id].add(val);
      renderQuestionnaire();
    }
    function siPickGrav(zone, col) {
      if (S.gravity[zone] === col) delete S.gravity[zone];
      else S.gravity[zone] = col;
      renderQuestionnaire();
    }
    function siToggleI(val) {
      if (S.incidenze.has(val)) S.incidenze.delete(val);
      else S.incidenze.add(val);
      renderQuestionnaire();
    }
    function siPickIncidTipo(val) {
      if (S.answers['incid_tipo'] === val) delete S.answers['incid_tipo'];
      else S.answers['incid_tipo'] = val;
      renderQuestionnaire();
    }
    function siToggleIncidTab(val) {
      if (S.incidenzeTab.has(val)) S.incidenzeTab.delete(val);
      else S.incidenzeTab.add(val);
      renderQuestionnaire();
    }

    function siResetForm() {
      S = { step:'conoscitiva', qIdx:0, casoTipo:null, answers:{}, checkAns:{}, otherTxt:{}, gravity:{}, incidenze:new Set(), incidenzeTab:new Set() };
      renderQuestionnaire();
    }

    window.siSelectCaso = siSelectCaso;
    window.siGoBack = siGoBack;
    window.siGoNext = siGoNext;
    window.siPickR = siPickR;
    window.siPickS = siPickS;
    window.siToggleC = siToggleC;
    window.siPickGrav = siPickGrav;
    window.siToggleI = siToggleI;
    window.siPickIncidTipo = siPickIncidTipo;
    window.siToggleIncidTab = siToggleIncidTab;
    window.siResetForm = siResetForm;

    function siSetAnswer(key, val) {
      S.answers[key] = val;
    }
    function siSetOtherTxt(key, val) {
      S.otherTxt[key] = val;
    }
    window.siSetAnswer = siSetAnswer;
    window.siSetOtherTxt = siSetOtherTxt;

    function generaHTMLPdf() {
      const nome = S.answers['1_first'] || '';
      const cognome = S.answers['1_last'] || '';
      const timestamp = new Date().toLocaleString('it-IT');
      const casoTipo = S.casoTipo || '';
      const incidenzaTipo = S.answers['incid_tipo'] || 'Non specificato';
      
      const tutteDomande = [...Q_CONOSCITIVA, ...Q_INDAGINE, ...Q_UOMO, ...Q_DONNA, ...Q_MAMMA, ...Q_MENOPAUSA, ...Q_UOMOMEZZA, ...Q_CHEMIO, ...Q_VISIVA];
      let risposteHTML = '';
      let checkboxHTML = '';
      
      tutteDomande.forEach(q => {
        if (S.answers[q.id] !== undefined) {
          risposteHTML += '<div style="margin-bottom:8px;padding:8px 12px;background:#fafafa;border-radius:4px;"><strong>' + q.q + ':</strong> ' + S.answers[q.id] + '</div>';
        }
        if (S.checkAns[q.id] && S.checkAns[q.id].size > 0) {
          checkboxHTML += '<div style="margin-bottom:8px;padding:8px 12px;background:#fafafa;border-radius:4px;"><strong>' + q.q + ':</strong> ' + Array.from(S.checkAns[q.id]).join(', ') + '</div>';
        }
      });
      
      let gravityHTML = '';
      Object.entries(S.gravity).forEach(([zona, val]) => {
        const pct = (val + 1) * 20;
        gravityHTML += '<div style="display:flex;justify-content:space-between;padding:8px 12px;background:#fafafa;margin-bottom:5px;border-radius:4px;"><span>' + zona + '</span><div style="width:100px;height:8px;background:#e5e5e5;border-radius:4px;overflow:hidden;"><div style="height:100%;width:' + pct + '%;background:#F5C200;"></div></div></div>';
      });
      
      const incidenze = Array.from(S.incidenze);
      let incidenzeBadges = incidenze.map(i => '<span style="display:inline-block;background:#F5C200;color:#fff;padding:3px 10px;border-radius:12px;font-size:12px;margin:3px;">' + i + '</span>').join('');
      if (!incidenzeBadges) incidenzeBadges = '<span style="color:#888;">Nessuna</span>';
      
      const incidenzeTab = Array.from(S.incidenzeTab);
      let incidenzeTabBadges = incidenzeTab.map(i => '<span style="display:inline-block;background:transparent;border:1px solid #F5C200;color:#333;padding:3px 10px;border-radius:12px;font-size:12px;margin:3px;">' + i + '</span>').join('');
      if (!incidenzeTabBadges) incidenzeTabBadges = '<span style="color:#888;">Nessuna</span>';
     
      return '<!DOCTYPE html><html><head><meta charset="UTF-8"><style>body{font-family:Segoe UI,Arial,sans-serif;padding:40px;color:#1a1a1a;font-size:14px}h1{color:#F5C200;border-bottom:2px solid #F5C200;padding-bottom:10px;margin-bottom:30px;font-size:24px}.header-subtitle{color:#666;font-size:12px;margin-top:-25px;margin-bottom:30px}.info-box{background:#f8f7f4;padding:20px;border-radius:8px;margin-bottom:30px;border-left:4px solid #F5C200}h2{color:#333;font-size:16px;margin-top:30px;margin-bottom:15px;padding-bottom:5px;border-bottom:1px solid #ddd}.footer{margin-top:40px;padding-top:20px;border-top:1px solid #ddd;font-size:11px;color:#888;text-align:center}</style></head><body><h1>Scheda Tricologica</h1><p class="header-subtitle">Beautri S.R.L. — Centro Tricologico</p><div class="info-box"><p><strong>Cliente:</strong> ' + cognome + ' ' + nome + '</p><p><strong>Caso:</strong> ' + casoTipo + '</p><p><strong>Data compilazione:</strong> ' + timestamp + '</p></div><h2>Risposte Questionario</h2>' + (risposteHTML || '<p style="color:#888;">Nessuna risposta</p>') + '<h2>Selezioni Multiple</h2>' + (checkboxHTML || '<p style="color:#888;">Nessuna selezione</p>') + '<h2>Tipo di Incidenza</h2><p><span style="display:inline-block;background:#F5C200;color:#fff;padding:3px 10px;border-radius:12px;font-size:12px;">' + incidenzaTipo + '</span></p><h2>Patologie Riscontrate</h2><div>' + incidenzeBadges + '</div><h2>Dettaglio Incidenze</h2><div>' + incidenzeTabBadges + '</div><h2>Gravità per Zona</h2>' + (gravityHTML || '<p style="color:#888;">Nessuna gravità specificata</p>') + '<div class="footer">Documento generato automaticamente — ' + timestamp + '</div></body></html>';
    }

    function showSiToast(title, desc, type) {
      showToast(title, desc, type);
    }

    async function fetchWithTimeout(url, options, timeoutMs = 30000) {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const response = await fetch(url, { ...options, signal: controller.signal });
        clearTimeout(timeoutId);
        return response;
      } catch (err) {
        clearTimeout(timeoutId);
        throw err;
      }
    }

    function base64ToBlob(base64, type = 'application/pdf') {
      const byteCharacters = atob(base64);
      const byteNumbers = new Array(byteCharacters.length);
      for (let i = 0; i < byteCharacters.length; i++) {
        byteNumbers[i] = byteCharacters.charCodeAt(i);
      }
      const byteArray = new Uint8Array(byteNumbers);
      return new Blob([byteArray], {type: type});
    }

    async function siSaveAndUpload() {
      const nome = S.answers['1_first'] || '';
      const cognome = S.answers['1_last'] || '';
      const clientFullName = (cognome + ' ' + nome).trim() || 'Cliente Senza Nome';
      const clientId = 'si_' + Date.now() + Math.random().toString(36).substring(2, 7);

      showSiToast("Salvataggio in corso", "Salvataggio del record nel database...", "loading");

      try {
        const docData = {
          id: clientId,
          name: clientFullName,
          recordType: 'scheda_interna',
          casoTipo: S.casoTipo || 'generico',
          createdAt: firebaseActive ? firebase.firestore.FieldValue.serverTimestamp() : Date.now(),
          answers: S.answers,
          checkAns: Object.fromEntries(
            Object.entries(S.checkAns).map(([k, set]) => [k, Array.from(set || [])])
          ),
          otherTxt: S.otherTxt,
          gravity: S.gravity,
          incidenze: Array.from(S.incidenze || []),
          incidenzeTab: Array.from(S.incidenzeTab || [])
        };

        if (firebaseActive) {
          await db.collection('tricologia_consultations').doc(clientId).set(docData);
        } else {
          const offlineList = JSON.parse(localStorage.getItem('beautri_offline_consultations') || '[]');
          offlineList.push(docData);
          localStorage.setItem('beautri_offline_consultations', JSON.stringify(offlineList));
        }

        showSiToast("Scheda Salvata!", "La scheda clinica è stata salvata con successo.", "success");
        setTimeout(hideToast, 1500);

        siResetForm();
        const tabBtnStorico = document.getElementById('btn-tab-storico');
        if (tabBtnStorico) {
          tabBtnStorico.click();
        }

      } catch (err) {
        console.error('Errore durante il salvataggio:', err);
        showSiToast("Errore di Salvataggio", err.message || "Impossibile salvare la scheda. Riprova.", "error");
      }
    }

    function optColorClass(val) {
      const v = (val || '').trim();
      if (v === 'Sì') return ' opt-si';
      if (v === 'No') return ' opt-no';
      if (v === 'Maschio') return ' opt-maschio';
      if (v === 'Femmina') return ' opt-femmina';
      return '';
    }

    function escQ(s) {
      return (s||'').replace(/\\/g,'\\\\').replace(/'/g,"\\'");
    }

    // Helper Toast
    function showToast(title, desc, type, duration = 0) {
      toastTitle.textContent = title;
      toastDesc.textContent = desc;

      toastIconLoader.style.display = "none";
      toastIconSuccess.style.display = "none";
      toastIconError.style.display = "none";

      if (type === "loading") {
        toastIconLoader.style.display = "flex";
      } else if (type === "success") {
        toastIconSuccess.style.display = "flex";
      } else {
        toastIconError.style.display = "flex";
      }

      toastOverlay.classList.add('show');

      if (duration > 0) {
        setTimeout(hideToast, duration);
      }
    }

    // Inizializza il questionario della Scheda Interna che è attiva di default al caricamento
    initQuestionnaire();

    // Ripristina il tab storico se specificato nella query string (es: per tornare indietro da landing)
    const urlParams = new URLSearchParams(window.location.search);
    if (urlParams.get('tab') === 'history') {
      const tabBtnStorico = document.querySelector('.tab-btn[data-tab="tab-storico"]');
      if (tabBtnStorico) {
        setTimeout(() => {
          tabBtnStorico.click();
        }, 100);
      }
    }

    function hideToast() {
      toastOverlay.classList.remove('show');
    }
  }

  // ── SEZIONE CLIENTE (Landing Page smartphone) ──
  function initClientApp() {
    console.log("Inizializzazione landing page cliente...");

    const clientLoader = document.getElementById('client-loader');
    const clientError = document.getElementById('client-error');
    const clientContent = document.getElementById('client-content');

    const displayClientName = document.getElementById('display-client-name');
    const displayDate = document.getElementById('display-date');
    const btnViewPdf = document.getElementById('btn-view-pdf');
    const pdfModal = document.getElementById('pdf-modal');
    const pdfModalIframe = document.getElementById('pdf-modal-iframe');
    const btnPdfFullscreen = document.getElementById('btn-pdf-fullscreen');
    const pdfModalClose = document.getElementById('pdf-modal-close');
    const btnBackToAdmin = document.getElementById('btn-back-to-admin');
    
    // Mostra il tasto indietro se visualizzato dall'amministratore Daniela (?admin=true)
    const urlParams = new URLSearchParams(window.location.search);
    if (urlParams.get('admin') === 'true' && btnBackToAdmin) {
      btnBackToAdmin.style.display = 'flex';
      btnBackToAdmin.setAttribute('href', 'index.html?admin=true&tab=history');
    }

    const displayTreatmentsList = document.getElementById('display-treatments-list');
    const displayPaymentPlan = document.getElementById('display-payment-plan');
    const cardProductsSection = document.getElementById('card-products-section');
    const displayProductsList = document.getElementById('display-products-list');
    
    // Countdown
    const countdownContainer = document.getElementById('countdown-container');
    const countdownTitleText = document.getElementById('countdown-title-text');
    const countdownTimer = document.getElementById('countdown-timer');
    const timerDays = document.getElementById('timer-days');
    const timerHours = document.getElementById('timer-hours');
    const timerMins = document.getElementById('timer-mins');
    const timerSecs = document.getElementById('timer-secs');
    const countdownExactDate = document.getElementById('countdown-exact-date');
    const offerExpiredText = document.getElementById('offer-expired-text');

    const btnViewMenu = document.getElementById('btn-view-menu');
    const displayHours = document.getElementById('display-hours');
    const btnWhatsappContact = document.getElementById('btn-whatsapp-contact');

    const clientId = urlParams.get('id');

    if (!clientId) {
      showErrorState();
      return;
    }

    // ── GESTIONE MODALE PDF IN-PAGE (CON PULSANTE X DI CHIUSURA) ──
    function closePdfModal() {
      if (pdfModal) {
        pdfModal.style.display = 'none';
      }
      if (pdfModalIframe) {
        pdfModalIframe.src = '';
      }
      document.body.style.overflow = ''; // Ripristina lo scroll normale della pagina
    }

    if (pdfModalClose) {
      pdfModalClose.onclick = closePdfModal;
    }

    if (pdfModal) {
      pdfModal.onclick = function(e) {
        if (e.target === pdfModal) {
          closePdfModal();
        }
      };
    }

    // ── GESTIONE MODALE ALTRE INFORMAZIONI SUL PERCORSO ──
    const btnOpenInfoPercorso = document.getElementById('btn-open-info-percorso');
    const infoPercorsoModal = document.getElementById('info-percorso-modal');
    const infoPercorsoClose = document.getElementById('info-percorso-close');

    function closeInfoPercorsoModal() {
      if (infoPercorsoModal) {
        infoPercorsoModal.style.display = 'none';
      }
      document.body.style.overflow = '';
    }

    function openInfoPercorsoModal() {
      if (infoPercorsoModal) {
        infoPercorsoModal.style.display = 'flex';
        document.body.style.overflow = 'hidden';
        if (window.lucide) {
          lucide.createIcons();
        }
      }
    }

    if (btnOpenInfoPercorso) {
      btnOpenInfoPercorso.onclick = openInfoPercorsoModal;
    }

    if (infoPercorsoClose) {
      infoPercorsoClose.onclick = closeInfoPercorsoModal;
    }

    if (infoPercorsoModal) {
      infoPercorsoModal.onclick = function(e) {
        if (e.target === infoPercorsoModal) {
          closeInfoPercorsoModal();
        }
      };
    }

    // ── GESTIONE MODALE ALTRE INFORMAZIONI SUL PERCORSO DI MANTENIMENTO ──
    const btnOpenInfoMantenimento = document.getElementById('btn-open-info-mantenimento');
    const infoMantenimentoModal = document.getElementById('info-mantenimento-modal');
    const infoMantenimentoClose = document.getElementById('info-mantenimento-close');

    function closeInfoMantenimentoModal() {
      if (infoMantenimentoModal) {
        infoMantenimentoModal.style.display = 'none';
      }
      document.body.style.overflow = '';
    }

    function openInfoMantenimentoModal() {
      if (infoMantenimentoModal) {
        infoMantenimentoModal.style.display = 'flex';
        document.body.style.overflow = 'hidden';
        if (window.lucide) {
          lucide.createIcons();
        }
      }
    }

    if (btnOpenInfoMantenimento) {
      btnOpenInfoMantenimento.onclick = openInfoMantenimentoModal;
    }

    if (infoMantenimentoClose) {
      infoMantenimentoClose.onclick = closeInfoMantenimentoModal;
    }

    if (infoMantenimentoModal) {
      infoMantenimentoModal.onclick = function(e) {
        if (e.target === infoMantenimentoModal) {
          closeInfoMantenimentoModal();
        }
      };
    }

    document.addEventListener('keydown', function(e) {
      if (e.key === 'Escape') {
        if (pdfModal && pdfModal.style.display === 'flex') {
          closePdfModal();
        }
        if (infoPercorsoModal && infoPercorsoModal.style.display === 'flex') {
          closeInfoPercorsoModal();
        }
        if (infoMantenimentoModal && infoMantenimentoModal.style.display === 'flex') {
          closeInfoMantenimentoModal();
        }
      }
    });

    // 2. Carica i dati
    loadClientData(clientId);

    async function loadClientData(id) {
      try {
        if (firebaseInitError) {
          throw new Error("Errore inizializzazione database: " + (firebaseInitError.message || firebaseInitError));
        }

        let clientData = null;

        if (firebaseActive) {
          const doc = await db.collection('tricologia_consultations').doc(id).get();
          if (doc.exists) {
            clientData = doc.data();
          }
        }

        // Se non trovato in Firebase o Firebase non attivo, cerca in localStorage locale
        if (!clientData) {
          const localConsultations = JSON.parse(localStorage.getItem('beautri_local_consultations') || '[]');
          clientData = localConsultations.find(item => item.id === id);
        }

        if (clientData) {
          renderClientData(clientData);
        } else {
          const configInfo = firebaseActiveConfig ? JSON.stringify(firebaseActiveConfig) : "NESSUNA";
          showErrorState(`Nessuna consulenza trovata con ID '${id}'. DB attivo: ${configInfo}`);
        }
      } catch (err) {
        console.error("Errore caricamento dati cliente:", err);
        showErrorState(err.message || err);
      }
    }

    function renderClientData(data) {
      // Nome e Data
      displayClientName.textContent = data.name;
      
      let formattedDate = "Data non disponibile";
      if (data.createdAt) {
        const dateObj = data.createdAt.seconds ? new Date(data.createdAt.seconds * 1000) : new Date(data.createdAt);
        formattedDate = dateObj.toLocaleDateString('it-IT', { day: '2-digit', month: '2-digit', year: 'numeric' });
      }
      displayDate.textContent = `Consulenza effettuata il ${formattedDate}`;

      // PDF Report Button -> Apre il report direttamente all'interno della modale in-page
      btnViewPdf.onclick = function() {
        if (data.pdfUrl) {
          if (btnPdfFullscreen) {
            btnPdfFullscreen.href = data.pdfUrl;
          }
          if (pdfModalIframe) {
            // Su mobile e iOS Safari i file PDF grezzi in un iframe vengono tagliati alla sola prima pagina.
            // Il viewer incorporato converte tutte le pagine in un flusso scrollabile completo su iPhone, iPad, Android e PC.
            let viewerUrl = data.pdfUrl;
            if (data.pdfUrl.startsWith('http://') || data.pdfUrl.startsWith('https://')) {
              viewerUrl = `https://docs.google.com/viewer?url=${encodeURIComponent(data.pdfUrl)}&embedded=true`;
            }
            pdfModalIframe.src = viewerUrl;
          }
          if (pdfModal) {
            pdfModal.style.display = 'flex';
            document.body.style.overflow = 'hidden'; // Blocca lo scroll sotto mentre il report è aperto
            if (window.lucide) {
              lucide.createIcons();
            }
          }
        } else {
          alert("Il report fotografico è in fase di elaborazione da parte del salone.");
        }
      };

      // Relazione della Consulenza
      const cardRelationSection = document.getElementById('card-relation-section');
      const displayRelation = document.getElementById('display-relation');
      if (cardRelationSection && displayRelation) {
        if (data.relation) {
          displayRelation.textContent = data.relation;
          cardRelationSection.style.display = "block";
        } else {
          cardRelationSection.style.display = "none";
        }
      }

      // Percorso
      displayTreatmentsList.innerHTML = "";
      
      let treatmentsList = [];
      if (data.treatments && data.treatments.length > 0) {
        treatmentsList = data.treatments;
      } else if (data.treatment) {
        // Fallback per vecchie consulenze nel database
        treatmentsList = [{
          name: data.treatment,
          sessionsCount: data.sessions || 1,
          pricePerSession: data.sessions ? (data.price / data.sessions) : data.price
        }];
      }

      let totalSessions = 0;
      let totalPrice = 0;

      // Grafica nuova del 19/12/2026 (come il mantenimento): un solo elenco, un riquadro per trattamento.
      // Il vecchio «piano di pagamento» ripeteva le stesse cose e non si mostra più.
      const euroTxt = (n) => { const v = Number(n) || 0; return (Number.isInteger(v) ? String(v) : v.toFixed(2).replace('.', ',')) + ' €'; };
      // I nomi salvati tutti in maiuscolo ("LENIRE") si mostrano come "Lenire"
      const nomeBello = (n) => { const x = String(n || ''); return (x && x === x.toUpperCase()) ? x.charAt(0) + x.slice(1).toLowerCase() : x; };

      treatmentsList.forEach((t, index) => {
        totalSessions += t.sessionsCount;
        totalPrice += t.sessionsCount * t.pricePerSession;

        const num = `<span class="mnt-num"><b>${escHtml(t.sessionsCount)}</b> ${t.sessionsCount == 1 ? 'seduta' : 'sedute'}</span>`;
        let quando = num;
        if (treatmentsList.length > 1) {
          if (index === 0) quando = (t.sessionsCount == 1 ? 'la prima ' : 'le prime ') + num;
          else quando = (t.sessionsCount == 1 ? 'la successiva ' : 'le successive ') + num;
        }

        const itemDiv = document.createElement('div');
        itemDiv.className = 'mnt-fase';
        itemDiv.innerHTML = `
          <div class="mnt-tx"><p class="mnt-k">${quando}</p><p class="mnt-n">${escHtml(nomeBello(t.name))}</p></div>
          <div class="mnt-pr"><p class="mnt-lab">a seduta</p><p class="mnt-now">${euroTxt(t.pricePerSession)}</p></div>
        `;
        displayTreatmentsList.appendChild(itemDiv);
      });

      const percorsoSedute = document.getElementById('percorso-sedute-text');
      if (percorsoSedute) percorsoSedute.textContent = totalSessions ? ` · ${totalSessions} ${totalSessions == 1 ? 'seduta' : 'sedute'}` : '';
      if (displayPaymentPlan) { displayPaymentPlan.innerHTML = ""; displayPaymentPlan.style.display = 'none'; }

      // Prodotti
      if (data.products && data.products.length > 0) {
        displayProductsList.innerHTML = "";
        const prodMantenimento = true; // dal 19/12/2026 la grafica nuova vale per tutte le consulenze
        cardProductsSection.classList.toggle('mnt-prod', prodMantenimento);
        const prodIntro = document.getElementById('products-intro-text');
        if (prodIntro) prodIntro.style.display = prodMantenimento ? '' : 'none';
        data.products.forEach(p => {
          const li = document.createElement('li');
          li.className = 'prod-item';

          if (prodMantenimento) {
            // Stessa grafica del riquadro mantenimento: prezzo "29 €", quantità solo se più di 1
            let tot = p.price ? parseFloat(p.price) : (LEGACY_PRODUCT_PRICES[p.name] ? LEGACY_PRODUCT_PRICES[p.name] * p.qty : NaN);
            const totTxt = isNaN(tot) ? '' : (Number.isInteger(tot) ? String(tot) : tot.toFixed(2).replace('.', ',')) + ' €';
            const q = parseInt(p.qty, 10);
            const fotoFile = PRODUCT_IMAGES[String(p.name || '').trim().toLowerCase()];
            const foto = fotoFile
              ? `<span class="mnt-foto"><img src="foto-prodotti/${fotoFile}.webp" alt="" loading="lazy"></span>`
              : `<span class="mnt-foto"><svg viewBox="0 0 24 24" fill="none" stroke="#B48F00" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M9 3h6v3H9zM8 6h8l1 3v10a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2V9z"/></svg></span>`;
            li.innerHTML = `
              ${foto}
              <span><b>${escHtml(p.name)}</b>${q > 1 ? `<span class="mnt-q">× ${q}</span>` : ''}</span>
              ${totTxt ? `<span class="mnt-p">${totTxt}</span>` : ''}
            `;
            displayProductsList.appendChild(li);
            return;
          }
          
          let priceText = '';
          if (p.price) {
            priceText = `<span style="font-weight: 800; color: var(--gold-hover); font-size: 15px; margin-left: auto;">€ ${parseFloat(p.price).toFixed(2)}</span>`;
          } else {
            // Calcola retroattivamente per le consulenze passate se il prodotto è in listino
            const listPrice = LEGACY_PRODUCT_PRICES[p.name];
            if (listPrice) {
              priceText = `<span style="font-weight: 800; color: var(--gold-hover); font-size: 15px; margin-left: auto;">€ ${(listPrice * p.qty).toFixed(2)}</span>`;
            }
          }

          li.innerHTML = `
            <div style="display: flex; align-items: center; gap: 10px;">
              <span class="prod-name">${p.name}</span>
              <span class="prod-qty">Q.tà: ${p.qty}</span>
            </div>
            ${priceText}
          `;
          displayProductsList.appendChild(li);
        });
        cardProductsSection.style.display = "block";
      } else {
        cardProductsSection.style.display = "none";
      }

      // Menù Trattamenti
      btnViewMenu.onclick = function() {
        window.open(data.menuLink || DEFAULT_MENU, '_blank');
      };

      // Orari con evidenziazione dei giorni di apertura in grassetto
      const rawHours = data.salonHours || DEFAULT_HOURS;
      let formattedHoursHTML = "";
      if (rawHours) {
        const lines = rawHours.split('\n');
        formattedHoursHTML = lines.map(line => {
          const lower = line.toLowerCase();
          const isOpenDay = lower.includes('marted') || 
                            lower.includes('mercoled') || 
                            lower.includes('gioved') || 
                            lower.includes('venerd') || 
                            lower.includes('sabat');
          if (isOpenDay) {
            return `<strong>${line}</strong>`;
          }
          return `<span style="color: var(--gray);">${line}</span>`;
        }).join('<br>');
      }
      displayHours.innerHTML = formattedHoursHTML;

      // WhatsApp Contact
      const waText = `Ciao Daniela, ho appena visualizzato la mia consulenza personalizzata del ${formattedDate}. Vorrei avere maggiori informazioni sul mio percorso!`;
      btnWhatsappContact.onclick = function() {
        // Apri chat di WhatsApp col centro al numero +39 3313348233
        window.open(`https://wa.me/393313348233?text=${encodeURIComponent(waText)}`, '_blank');
      };

      // Gestione Countdown Validità Offerta
      if (data.expiryDate) {
        initCountdown(data.expiryDate);
      }

      // Render condizionale in base alla tipologia di consulenza (iniziale, controllo, mantenimento)
      const typeVal = data.type || 'iniziale';

      const cardPercorsoSection = document.getElementById('card-percorso-section');
      const cardMenuSection = document.getElementById('card-menu-section');
      const percorsoTitleText = document.getElementById('percorso-title-text');
      const cardMantenimentoSection = document.getElementById('card-mantenimento-section');
      
      if (typeVal === 'controllo') {
        if (cardPercorsoSection) cardPercorsoSection.style.display = 'none';
        if (cardProductsSection) cardProductsSection.style.display = 'none';
        if (countdownContainer) countdownContainer.style.display = 'none';
        if (cardMenuSection) cardMenuSection.style.display = 'none';
        if (cardMantenimentoSection) cardMantenimentoSection.style.display = 'none';
      } else if (typeVal === 'mantenimento') {
        if (cardPercorsoSection) cardPercorsoSection.style.display = 'none';
        if (cardProductsSection) cardProductsSection.style.display = (data.products && data.products.length > 0) ? 'block' : 'none';
        if (countdownContainer) countdownContainer.style.display = data.expiryDate ? 'block' : 'none';
        if (cardMenuSection) cardMenuSection.style.display = 'block';
        if (cardMantenimentoSection) {
          cardMantenimentoSection.style.display = 'block';
          
          // Popola i prezzi e il risparmio (grafica nuova del 19/12/2026, i dati salvati non cambiano)
          const displayMaintPriceUnica = document.getElementById('maint-price-unica');
          const displayMaintPriceSeduta = document.getElementById('maint-price-seduta');
          const displayMaintSavings = document.getElementById('maint-savings');
          const maintTitleText = document.getElementById('mantenimento-title-text');
          const maintPriceFull = document.getElementById('maint-price-full');
          const maintSeatValue = document.getElementById('maint-seat-value');
          const maintProductValue = document.getElementById('maint-product-value');
          const maintSavingsBox = document.getElementById('maint-savings-box');
          const maintSeatSuffix = document.getElementById('maint-price-seduta-suffix');

          // I prezzi sono salvati come testo ("Lei 998€", ma anche "Lui 572€ Lei 814/858€" nelle consulenze vecchie).
          // Se il testo contiene un solo numero lo mostro pulito ("998 €") e ci faccio i conti; altrimenti lo mostro com'è.
          const soloNumero = (txt) => {
            const m = String(txt || '').trim().match(/^(?:lui|lei)?\s*€?\s*(\d+(?:[.,]\d{1,2})?)\s*€?$/i);
            return m ? parseFloat(m[1].replace(',', '.')) : null;
          };
          const euro = (n) => (Number.isInteger(n) ? String(n) : n.toFixed(2).replace('.', ',')) + ' €';

          const unicaTxt = data.maintenancePriceUnica || "Lui 572€ Lei 814/858€";
          const sedutaTxt = data.maintenancePriceSeduta || "Lui 52€ Lei 74/78€";
          const unicaNum = soloNumero(unicaTxt);
          const sedutaNum = soloNumero(sedutaTxt);
          // Consulenze dal 18/12/2026 in poi (prezzi 2027): hanno il campo maintenanceSavingsHidden.
          const prezzi2027 = data.maintenanceSavingsHidden === true;

          if (displayMaintPriceUnica) {
            displayMaintPriceUnica.textContent = unicaNum !== null ? euro(unicaNum) : unicaTxt;
            displayMaintPriceUnica.classList.toggle('mnt-testo', unicaNum === null);
          }
          if (displayMaintPriceSeduta) {
            displayMaintPriceSeduta.textContent = sedutaNum !== null ? euro(sedutaNum) : sedutaTxt;
            if (displayMaintPriceSeduta.parentElement) displayMaintPriceSeduta.parentElement.classList.toggle('mnt-testo', sedutaNum === null);
            if (maintSeatSuffix) maintSeatSuffix.style.display = sedutaNum !== null ? '' : 'none';
          }
          // Totale barrato = 12 sedute pagate una per una (solo se è davvero più alto dell'unica soluzione)
          if (maintPriceFull) {
            if (unicaNum !== null && sedutaNum !== null && sedutaNum * 12 > unicaNum) {
              maintPriceFull.textContent = euro(sedutaNum * 12);
              maintPriceFull.style.display = '';
            } else {
              maintPriceFull.style.display = 'none';
            }
          }
          if (maintSeatValue) {
            maintSeatValue.textContent = sedutaNum !== null ? 'valore ' + euro(sedutaNum) : '';
            maintSeatValue.style.display = sedutaNum !== null ? '' : 'none';
          }
          // "valore 29/49 €" del prodotto in omaggio: solo con i prezzi 2027
          if (maintProductValue) maintProductValue.style.display = prezzi2027 ? '' : 'none';

          if (displayMaintSavings) {
            let risparmio = "";
            if (data.maintenanceSavings) {
              risparmio = data.maintenanceSavings;                 // scritto a mano: vale sempre quello
            } else if (!prezzi2027) {
              risparmio = "200/230€";                              // consulenze vecchie: come sono sempre state
            } else if (sedutaNum !== null) {
              // Consulenze nuove: 2 Beautrì Check (94) + 1 seduta + 1 prodotto (29 oppure 49)
              risparmio = `${94 + sedutaNum + 29}/${94 + sedutaNum + 49} €`;
            }
            displayMaintSavings.textContent = risparmio;
            if (maintSavingsBox) maintSavingsBox.style.display = risparmio ? '' : 'none';
          }
          if (maintTitleText) {
            const liv = String(data.maintenanceLevel || '').trim();
            maintTitleText.textContent = liv ? `Mantenimento · ${liv.charAt(0).toUpperCase()}${liv.slice(1).toLowerCase()}` : 'Mantenimento';
          }
        }
      } else {
        if (cardPercorsoSection) cardPercorsoSection.style.display = 'block';
        if (cardMenuSection) cardMenuSection.style.display = 'block';
        if (cardMantenimentoSection) cardMantenimentoSection.style.display = 'none';
        if (countdownContainer) countdownContainer.style.display = data.expiryDate ? 'block' : 'none';
        
        if (percorsoTitleText) {
          percorsoTitleText.textContent = "Il tuo Percorso Personalizzato";
        }
      }

      // Mostra contenuto e nascondi loader
      clientLoader.style.display = "none";
      clientContent.style.display = "block";
    }

    function initCountdown(expiryDateStr) {
      // Sostituiamo i trattini con gli slash per la massima compatibilità Safari iOS
      const cleanDateStr = expiryDateStr.replace(/-/g, "/");
      const expiryTime = new Date(cleanDateStr + ' 23:59:59').getTime();
      let timerInterval = null;
      
      const updateTimer = () => {
        const now = new Date().getTime();
        const diff = expiryTime - now;

        if (isNaN(diff) || diff <= 0) {
          // Offerta scaduta o data non valida
          if (timerInterval) clearInterval(timerInterval);
          countdownTimer.style.display = "none";
          countdownTitleText.style.display = "none";
          if (countdownExactDate) countdownExactDate.style.display = "none";
          
          if (!isNaN(expiryTime)) {
            const expDate = new Date(expiryTime);
            const formattedExp = expDate.toLocaleDateString('it-IT', { day: '2-digit', month: '2-digit', year: 'numeric' });
            offerExpiredText.textContent = `Proposta di trattamento scaduta il ${formattedExp}`;
          } else {
            offerExpiredText.textContent = `Proposta di trattamento scaduta`;
          }
          offerExpiredText.style.display = "block";
          countdownContainer.style.background = "var(--red-light)";
          countdownContainer.style.borderColor = "var(--red)";
          countdownContainer.style.animation = "none";
        } else {
          // Calcola giorni, ore, minuti, secondi
          const days = Math.floor(diff / (1000 * 60 * 60 * 24));
          const hours = Math.floor((diff % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
          const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
          const seconds = Math.floor((diff % (1000 * 60)) / 1000);

          timerDays.textContent = String(days).padStart(2, '0');
          timerHours.textContent = String(hours).padStart(2, '0');
          timerMins.textContent = String(minutes).padStart(2, '0');
          timerSecs.textContent = String(seconds).padStart(2, '0');

          if (!isNaN(expiryTime) && countdownExactDate) {
            const expDate = new Date(expiryTime);
            const formattedExp = expDate.toLocaleDateString('it-IT', { day: '2-digit', month: '2-digit', year: 'numeric' });
            countdownExactDate.innerHTML = `<span style="opacity: 0.85;">Offerta valida fino al:</span> <strong>${formattedExp}</strong>`;
            countdownExactDate.style.display = "block";
          }
        }
      };

      // Mostra container countdown
      countdownContainer.style.display = "block";
      updateTimer();
      timerInterval = setInterval(updateTimer, 1000);
    }

    function showErrorState(message) {
      clientLoader.style.display = "none";
      clientError.style.display = "block";
      if (message) {
        const p = clientError.querySelector('p');
        if (p) {
          p.innerHTML = `<strong>Dettaglio errore:</strong> ${message}`;
        }
      }
    }
  }
})();
