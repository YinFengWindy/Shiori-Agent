import { Eye, EyeSlash } from "@phosphor-icons/react";
import { useId, useState, type ComponentProps } from "react";
import { cx, iconButtonClass, settingsInputClass } from "../styles";

/** A single editable credential. Visibility is local to this field and starts concealed. */
export function CredentialInput({ id, className, disabled, ...props }: Omit<ComponentProps<"input">, "type">) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const [visible, setVisible] = useState(false);
  const label = visible ? "隐藏密钥" : "显示密钥";
  const Icon = visible ? EyeSlash : Eye;
  return (
    <div className="flex min-w-0 items-center gap-2">
      <input autoComplete="off" spellCheck={false} autoCapitalize="none" {...props} id={inputId}
        type={visible ? "text" : "password"} disabled={disabled} className={cx(className ?? settingsInputClass, "min-w-0 flex-1")} />
      <button type="button" className={iconButtonClass} aria-label={label} title={label} aria-controls={inputId}
        onMouseDown={event => event.preventDefault()} onClick={() => setVisible(current => !current)}>
        <Icon className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}
