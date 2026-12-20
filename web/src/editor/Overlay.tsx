import { useLayoutEffect, useRef } from "react";
import { LockKeyhole, MousePointerClick, X } from "lucide-react";
import { IconAction, QR, OutcomeIcon } from "./common";
import { useEditor } from "./controller";
import { num } from "./i18n";
import { type Outcome, isVariant, ruleKeys, variantIndex, variantCode, prettyRule } from "./draft";
function RouteDetail() {
  const { t, d, decision, lang } = useEditor();
  const winner = decision?.winner;
  const routes: Outcome[] = d.protected
    ? ["main"]
    : [...(d.ab ? d.variants.map((_, i) => variantCode(i)) : []), ...ruleKeys(d), "main"];
  return (
    <>
      <div className="detail-meta">
        <span>
          {d.protected ? <LockKeyhole size={16} /> : <MousePointerClick size={16} />}{" "}
          {num(d.clicks, lang)} {t.clicks}
        </span>
        {d.limit && (
          <span>
            {t.available} · {num(Math.max(Number(d.limit) - d.clicks, 0), lang)}
          </span>
        )}
      </div>
      {routes.map((k) => (
        <div className="path-row" key={k} data-applied={k === winner}>
          <OutcomeIcon code={k} />
          <div>
            <strong>
              {isVariant(k)
                ? d.variants[variantIndex(k)].name
                : k === "main"
                  ? t.main
                  : prettyRule(k, t, lang)}
            </strong>
            <small>{decision?.clean[k]}</small>
          </div>
          <span>{k === winner ? t.activeRule : t.notUsed}</span>
        </div>
      ))}
      <p className="hint">
        {d.protected
          ? d.pin
            ? t.pinOk
            : t.assumedPin
          : d.ab
            ? t.abNote
            : routes.length > 1
              ? t.rulesNote
              : t.direct}
      </p>
    </>
  );
}
export function Overlay() {
  const { t, modal, dialog, back, save, revert, manual, removed, mutating, busy, pending } =
    useEditor();
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const box = ref.current!;
    box.showModal();
    document.body.classList.add("editor-open");
    box.querySelector<HTMLElement>("#modal-title")?.focus({ preventScroll: true });
    return () => {
      box.close();
      document.body.classList.remove("editor-open");
    };
  }, []);
  const close = () => dialog(null);
  if (!modal) return null;
  const heading = {
    discard: t.closeAsk,
    qr: t.qrTitle,

    revert: t.revert,
    manual: t.manual,
    confirm: t.confirmVariant,
    route: t.outcome,
  }[modal];
  return (
    <dialog
      className="overlay"
      data-kind={modal}
      ref={ref}
      aria-labelledby="modal-title"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <div className="modal-inner">
        <div className="dialog-head">
          <h2 id="modal-title" tabIndex={-1}>
            {heading}
          </h2>
          <IconAction label={t.close} onClick={close}>
            <X size={18} />
          </IconAction>
        </div>
        {modal === "qr" ? (
          <QR large />
        ) : modal === "manual" ? (
          <input
            className="edit-field"
            aria-label={t.manual}
            readOnly
            onFocus={(e) => e.target.select()}
            value={manual}
          />
        ) : modal === "route" ? (
          <RouteDetail />
        ) : (
          <>
            {modal === "discard" ? (
              <p className="hint">{t.closeExplain}</p>
            ) : modal === "confirm" ? (
              <p className="hint">
                {t.loseVariant} <strong>{removed.map((a) => a.name).join(", ")}</strong>
              </p>
            ) : null}
            <div className="edit-dialog-actions">
              <button type="button" className="btn secondary" onClick={close}>
                {modal === "discard" ? t.keepEditing : t.cancel}
              </button>
              <button
                type="button"
                className="btn primary"
                disabled={modal === "confirm" && (mutating || busy || pending)}
                onClick={() => {
                  if (modal === "discard") back();
                  else if (modal === "revert") revert();
                  else save(true);
                }}
              >
                {modal === "discard" ? t.cancelEdit : modal === "revert" ? t.revert : t.confirm}
              </button>
            </div>
          </>
        )}
      </div>
    </dialog>
  );
}
