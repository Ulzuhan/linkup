import { dictionary } from "../dictionary.ts";
export const labels = {
  keep: [
    "El QR apunta al enlace corto. Puedes cambiar el destino en LinkUp sin reimprimirlo.",
    "The QR code points to your short link. You can change the destination in LinkUp without reprinting it.",
    "Le QR code renvoie au lien court. Vous pouvez modifier sa destination dans LinkUp sans le réimprimer.",
    "Der QR-Code verweist auf den Kurzlink. Du kannst das Ziel in LinkUp ändern, ohne neu zu drucken.",
  ],
  blocked: [
    "El enlace no se puede abrir ahora. Revisa su estado antes de imprimir.",
    "The link cannot be opened right now. Check its status before printing.",
    "Ce lien est indisponible. Vérifiez son état avant d’imprimer.",
    "Der Link kann derzeit nicht geöffnet werden. Prüfe seinen Status vor dem Drucken.",
  ],
  pin: [
    "Se pedirá el PIN al escanearlo.",
    "Scanning this code will ask for a PIN.",
    "Le code PIN sera demandé lors du scan.",
    "Beim Scannen wird die PIN abgefragt.",
  ],
  private: [
    "QR-Forge abrirá el enlace corto en modo estático con tu idioma y tema. El destino y el PIN quedan en LinkUp.",
    "QR-Forge opens the short link in static mode with your language and theme. The destination and PIN stay in LinkUp.",
    "QR-Forge ouvre le lien court en mode statique avec votre langue et votre thème. La destination et le code PIN restent dans LinkUp.",
    "QR-Forge öffnet den Kurzlink im statischen Modus mit deiner Sprache und deinem Design. Ziel und PIN bleiben in LinkUp.",
  ],
  include: [
    "Incluir mi título en la URL de QR-Forge",
    "Include my title in the QR-Forge URL",
    "Inclure mon titre dans l’URL QR-Forge",
    "Meinen Titel in die QR-Forge-URL aufnehmen",
  ],
  withTitle: [
    "El título se añade a la URL junto al enlace corto, el idioma y el tema. Evita datos privados en el título.",
    "The URL will include the title, short link, language and theme. Keep private details out of the title.",
    "L’URL inclura le titre, le lien court, la langue et le thème. Évitez les informations privées dans le titre.",
    "Die URL enthält Titel, Kurzlink, Sprache und Design. Verwende keine privaten Angaben im Titel.",
  ],
  error: [
    "No se pudo verificar el enlace. Inténtalo de nuevo.",
    "Couldn’t check the link. Try again.",
    "Impossible de vérifier le lien. Réessayez.",
    "Der Link konnte nicht geprüft werden. Versuche es erneut.",
  ],
  decorate: [
    "Personalizar el diseño",
    "Customise the design",
    "Personnaliser le style",
    "Design anpassen",
  ],
  short: ["Dirección que se imprime", "Printed address", "Adresse imprimée", "Gedruckte Adresse"],
} as const;
export const words = dictionary(labels);
export type Key = keyof typeof labels;
