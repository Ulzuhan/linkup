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
    "Solo se enviará la dirección corta. El QR se abrirá en modo estático.",
    "Only the short URL will be shared. The QR editor opens in static mode.",
    "Seule l’adresse courte sera partagée. L’éditeur s’ouvre en mode statique.",
    "Nur der Kurzlink wird übergeben. Der QR-Editor öffnet sich im statischen Modus.",
  ],
  include: [
    "Incluir mi título en la URL de QR-Forge",
    "Include my title in the QR-Forge URL",
    "Inclure mon titre dans l’URL QR-Forge",
    "Meinen Titel in die QR-Forge-URL aufnehmen",
  ],
  withTitle: [
    "Se enviarán la dirección corta y el título. El destino y el PIN quedan fuera.",
    "The short URL and title will be shared. The destination and PIN stay private.",
    "L’adresse courte et le titre seront partagés. La destination et le code PIN restent privés.",
    "Kurzlink und Titel werden übergeben. Ziel und PIN bleiben privat.",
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
