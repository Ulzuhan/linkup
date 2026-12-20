import { useLayoutEffect, useRef } from "react";
import { ArrowLeft, Check, PencilLine, Route, TriangleAlert, LoaderCircle } from "lucide-react";
import { EditorContext, useEditorState, type EditorProps } from "./editor/controller";
import { Fields } from "./editor/Fields";
import { Simulator } from "./editor/Simulator";
import { Overlay } from "./editor/Overlay";

export function Editor(props: EditorProps) {
  const state = useEditorState(props);
  const {
    t,
    tab,
    move,
    dirtyNow,
    leave,
    saved,
    save,
    mutating,
    busy,
    pending,
    modal,
    toast,
    failureText,
    decision,
  } = state;
  const title = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    const y = window.scrollY;
    window.scrollTo({ top: 0, behavior: "instant" });
    title.current?.focus({ preventScroll: true });
    return () => {
      requestAnimationFrame(() => window.scrollTo({ top: y, behavior: "instant" }));
    };
  }, []);
  return (
    <EditorContext.Provider value={state}>
      <div className="link-editor">
        <div className="app-stage" data-tab={tab}>
          <div className="editor-page">
            <div className="editor-bar">
              <div className="page-line">
                <div className="title-group">
                  <button
                    type="button"
                    className="back-editor icon-action"
                    disabled={mutating}
                    title={t.returnLink}
                    aria-label={t.returnLink}
                    onClick={leave}
                  >
                    <ArrowLeft size={20} />
                  </button>
                  <h1 ref={title} tabIndex={-1}>
                    {saved ? t.editor : t.newLink}
                  </h1>
                  {dirtyNow && (
                    <span className="unsaved" role="img" title={t.unsaved} aria-label={t.unsaved} />
                  )}
                </div>
                <div className="actions">
                  <button
                    type="button"
                    className="btn secondary cancel-edit"
                    disabled={mutating}
                    onClick={leave}
                  >
                    {t.cancel}
                  </button>
                  <button
                    type="button"
                    id="save"
                    className="btn primary save-btn"
                    onClick={() => save()}
                    disabled={!decision || pending || busy || mutating || (saved && !dirtyNow)}
                  >
                    {mutating ? <LoaderCircle className="saving" size={18} /> : <Check size={18} />}
                    <span className="full">{saved ? t.save : t.create}</span>
                    <span className="brief">{saved ? t.saveShort : t.create}</span>
                  </button>
                </div>
              </div>
              {failureText && (
                <div className="editor-fault" role="alert">
                  <TriangleAlert size={16} />
                  {failureText}
                  {state.fault && (
                    <button type="button" className="text-btn" onClick={state.retry}>
                      {t.retry}
                    </button>
                  )}
                </div>
              )}
              <div className="mobile-tabs" role="group" aria-label={t.editAndTest}>
                <button
                  type="button"
                  aria-pressed={tab === "editor"}
                  aria-controls="editor"
                  onClick={() => move("editor")}
                >
                  <PencilLine size={16} />
                  {t.edit}
                </button>
                <button
                  type="button"
                  aria-pressed={tab === "simulate"}
                  aria-controls="simulate"
                  onClick={() => move("simulate")}
                >
                  <Route size={16} />
                  {t.simulate}
                </button>
              </div>
            </div>
            <fieldset disabled={mutating} className="workspace">
              <Fields />
              <Simulator />
            </fieldset>
          </div>
          {modal && <Overlay key={modal} />}
          <div className="toast-layer" role="status">
            {toast && <span key={toast.id}>{toast.message}</span>}
          </div>
        </div>
      </div>
    </EditorContext.Provider>
  );
}
