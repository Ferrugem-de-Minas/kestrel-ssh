import { Terminal } from "@xterm/xterm";
import { useEffect, useRef, useState } from "react";
import { errorMessage } from "../../api/errors";
import { logsApi } from "../../api/vault";
import { Modal } from "../../components/Modal";
import { decodeBase64 } from "../../lib/base64";
import { terminalOptions } from "../../services/terminalSession";
import { useSettings } from "../../state/settingsStore";

/** Reproduz a gravação num terminal só de leitura. */
export function RecordingViewer({ id, title, onClose }: { id: string; title: string; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const term = new Terminal({
      ...terminalOptions(useSettings.getState()),
      cols: 110,
      rows: 28,
      fontSize: 12.5,
      disableStdin: true,
      cursorBlink: false,
      scrollback: 100000,
    });
    term.open(ref.current!);
    let alive = true;
    logsApi.recording(id).then(
      (b64) => alive && term.write(decodeBase64(b64)),
      (e) => setError(errorMessage(e)),
    );
    return () => {
      alive = false;
      term.dispose();
    };
  }, [id]);
  return (
    <Modal title={title} width={940} onClose={onClose}>
      {error && <p className="form-error">{error}</p>}
      <div className="recording" ref={ref} />
    </Modal>
  );
}
