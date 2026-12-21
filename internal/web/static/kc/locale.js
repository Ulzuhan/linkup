// Share the selected language with React without discarding the draft.
(() => {
  const bar = document.querySelector(".kn");
  if (!bar) return;
  const labels = {"en":{"apps":"Switch apps","navigation":"Navigation","language":"Language","applications":"Apps","close":"Close","myAccount":"My account","statusShort":"System status","appearance":"Appearance","system":"System","light":"Light","dark":"Dark","loginLabel":"Sign in","logoutLabel":"Sign out","privacyLabel":"Privacy","toolsLabel":"My tools","storageLabel":"Storage used","continueDoc":"Continue to DocDrop","cancelDoc":"Back to DocDrop","trippanel.desc":"Group travel","tabup.desc":"Shared expenses","docdrop.desc":"Large files","secretdrop.desc":"One-time secrets","linkup.desc":"Short links","qr-forge.desc":"Dynamic QR codes","pixelforge.desc":"Image tools","statusdrop.desc":"Uptime monitoring","oneleft.desc":"Game library","games.desc":"Playable demos","settings":"Settings","leaving":"Signing out…","newQR":"New QR","admin":"Administration","administrator":"Administrator","links":"Links","fallback":"Content in English"},"es":{"apps":"Cambiar de aplicación","navigation":"Navegación","language":"Idioma","applications":"Aplicaciones","close":"Cerrar","myAccount":"Mi cuenta","statusShort":"Estado del sistema","appearance":"Apariencia","system":"Sistema","light":"Claro","dark":"Oscuro","loginLabel":"Entrar","logoutLabel":"Salir","privacyLabel":"Privacidad","toolsLabel":"Mis herramientas","storageLabel":"Espacio utilizado","continueDoc":"Continuar a DocDrop","cancelDoc":"Volver a DocDrop","trippanel.desc":"Viajes en grupo","tabup.desc":"Gastos compartidos","docdrop.desc":"Archivos grandes","secretdrop.desc":"Secretos de un solo uso","linkup.desc":"Enlaces cortos","qr-forge.desc":"Códigos QR dinámicos","pixelforge.desc":"Edición de imágenes","statusdrop.desc":"Monitorización","oneleft.desc":"Biblioteca de videojuegos","games.desc":"Demos jugables","settings":"Ajustes","leaving":"Saliendo…","newQR":"Nuevo QR","admin":"Administración","administrator":"Administrador","links":"Enlaces","fallback":"Contenido en inglés"},"fr":{"apps":"Changer d’application","navigation":"Navigation","language":"Langue","applications":"Applications","close":"Fermer","myAccount":"Mon compte","statusShort":"État du système","appearance":"Apparence","system":"Système","light":"Clair","dark":"Sombre","loginLabel":"Connexion","logoutLabel":"Déconnexion","privacyLabel":"Confidentialité","toolsLabel":"Mes outils","storageLabel":"Espace utilisé","continueDoc":"Continuer vers DocDrop","cancelDoc":"Retour à DocDrop","trippanel.desc":"Voyages en groupe","tabup.desc":"Dépenses partagées","docdrop.desc":"Fichiers volumineux","secretdrop.desc":"Secrets à usage unique","linkup.desc":"Liens courts","qr-forge.desc":"QR codes dynamiques","pixelforge.desc":"Outils d’image","statusdrop.desc":"Surveillance","oneleft.desc":"Bibliothèque de jeux","games.desc":"Démos jouables","settings":"Paramètres","leaving":"Déconnexion…","newQR":"Nouveau QR","admin":"Administration","administrator":"Administrateur","links":"Liens","fallback":"Contenu en anglais"},"de":{"apps":"App wechseln","navigation":"Navigation","language":"Sprache","applications":"Anwendungen","close":"Schließen","myAccount":"Mein Konto","statusShort":"Systemstatus","appearance":"Darstellung","system":"System","light":"Hell","dark":"Dunkel","loginLabel":"Anmelden","logoutLabel":"Abmelden","privacyLabel":"Datenschutz","toolsLabel":"Meine Tools","storageLabel":"Belegter Speicherplatz","continueDoc":"Weiter zu DocDrop","cancelDoc":"Zurück zu DocDrop","trippanel.desc":"Gruppenreisen","tabup.desc":"Gemeinsame Ausgaben","docdrop.desc":"Große Dateien","secretdrop.desc":"Einmalnachrichten","linkup.desc":"Kurzlinks","qr-forge.desc":"Dynamische QR-Codes","pixelforge.desc":"Bildbearbeitung","statusdrop.desc":"Verfügbarkeit","oneleft.desc":"Spielesammlung","games.desc":"Spielbare Demos","settings":"Einstellungen","leaving":"Abmeldung…","newQR":"Neuer QR-Code","admin":"Verwaltung","administrator":"Administrator","links":"Links","fallback":"Inhalt auf Englisch"}};
  const onWorkspace = ["/","/settings"].includes(location.pathname);
  let lang = new URLSearchParams(location.search).get("lang");
  try {
    if (!Object.hasOwn(labels,lang)) lang = localStorage.getItem("kc-lang");
  } catch { /* preferences are optional */ }
  function render(code) {
    if (!Object.hasOwn(labels,code)) code = "en";
    const t = labels[code];
    try { localStorage.setItem("kc-lang",code); } catch { /* memory only */ }
    bar.lang = code;
    document.documentElement.lang = code;
    window.dispatchEvent(new Event("linkup:locale"));
    const set = (selector, value) => bar.querySelectorAll(selector).forEach(el=>el.setAttribute("aria-label",value));
    set(".kn-trigger, #kc-app-switcher",t.apps);
    set("[data-kn-close]",t.close);
    set(".kn-theme summary",t.appearance);
    set(".kn-languages summary",t.language+" · "+code.toUpperCase());
    set(".menu-trigger",[bar.querySelector(".who")?.textContent,t.myAccount].filter(Boolean).join(" · "));
    set(".kn-login",t.loginLabel);
    set(".top-action",t.links);
    bar.querySelector(".kn-languages summary").firstChild.nodeValue = code.toUpperCase();
    bar.querySelectorAll(".kn-languages a").forEach(a=>{
      if (a.lang === code) a.setAttribute("aria-current","page");
      else a.removeAttribute("aria-current");
    });
    bar.querySelectorAll("[data-kn-text]").forEach(el=>{ el.textContent=t[el.dataset.knText]; });
    bar.querySelectorAll("[data-kn-mode]").forEach(el=>{ el.textContent=t[el.dataset.knMode]; });
    bar.querySelectorAll(".kc-switcher-link").forEach(a=>{
      const slug = a.querySelector("[data-product]").dataset.product;
      a.querySelector(".kc-switcher-desc").textContent=t[slug+".desc"];
    });
    const links=bar.querySelectorAll(".kn-foot a");
    if(links.length) {
      links[0].href = "https://kaicorplabs.com/" + (code==="en"?"":code+"/");
      links[1].lastChild.nodeValue=t.myAccount;
      links[2].lastChild.nodeValue=t.statusShort;
    }
    const dashboard = document.querySelector('footer a[href^="https://status.kaicorplabs.com/app"]');
    if (dashboard) dashboard.href = "https://status.kaicorplabs.com/app?lang=" + code;
    bar.querySelectorAll(".kn-switch a[href^='https:'], .kn-switch a[href^='http://127.0.0.1:']").forEach(a=>{
      const u=new URL(a.href);
      if (u.hostname === "kaicorplabs.com" || u.port === "4173") return;
      u.searchParams.set("lang",code);
      a.href=u.href;
    });
  }
  if (!Object.hasOwn(labels,lang)) lang = navigator.language?.split("-")[0];
  render(lang);
  // An explicit review theme is an entry hint. Do not let it undo a
  // subsequent choice on reload or after a browser history restoration.
  document.addEventListener("kc:appearance",()=>{
    const url=new URL(location.href);
    if (!url.searchParams.has("theme")) return;
    url.searchParams.delete("theme");
    history.replaceState(history.state,"",url);
  });
  bar.querySelectorAll(".kn-languages a").forEach(a=>a.addEventListener("click",event=>{
    event.preventDefault();
    render(a.lang);
    if((onWorkspace || new URLSearchParams(location.search).has("lang")) && !location.hash) {
      const url=new URL(location.href);
      url.searchParams.set("lang",a.lang);
      history.replaceState(history.state,"",url);
    }
    const menu=a.closest("details");
    menu.open=false;
    menu.querySelector("summary").focus({preventScroll:true});
  }));
})();
