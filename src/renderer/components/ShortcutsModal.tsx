import { useRef } from "react";
import { X } from "lucide-react";
import { SHORTCUT_GROUPS } from "../../shared/shortcuts";
import { useDialogFocus } from "../hooks/useDialogFocus";

type ShortcutsModalProps = {
  onClose: () => void;
};

export function ShortcutsModal({ onClose }: ShortcutsModalProps) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  useDialogFocus(dialogRef);

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={onClose}>
      <div
        ref={dialogRef}
        className="modal shortcuts-modal"
        role="dialog"
        aria-modal="true"
        aria-label="快捷键总览"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="modal-header">
          <span className="modal-kicker">效率</span>
          <h2>快捷键</h2>
          <p className="modal-description">按通用 / 编辑 / 查找 / 标签页分组。</p>
        </div>
        <div className="shortcuts-body">
          {SHORTCUT_GROUPS.map((group) => (
            <section key={group.label} className="shortcuts-group" aria-label={group.label}>
              <h3>{group.label}</h3>
              <dl>
                {group.items.map(([keys, desc]) => (
                  <div key={keys + desc} className="shortcuts-row">
                    <dt>
                      {keys.split(" + ").map((part, index) => (
                        <span key={`${part}-${index}`}>
                          {index > 0 ? <em aria-hidden="true">+</em> : null}
                          <kbd>{part}</kbd>
                        </span>
                      ))}
                    </dt>
                    <dd>{desc}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
        <div className="modal-actions">
          <button type="button" className="primary" onClick={onClose}>
            <X size={14} /> 关闭
          </button>
        </div>
      </div>
    </div>
  );
}
