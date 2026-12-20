import { tr } from "../../lib/i18n";
import { useEffect, useState } from "react";
import { errorMessage } from "../../api/errors";
import { sessionsApi } from "../../api/sessions";
import { Field, Select } from "../../components/fields";
import { Modal } from "../../components/Modal";
import { openSerial } from "../../services/connectFlow";

const rates = [9600, 19200, 38400, 57600, 115200, 230400, 460800, 921600];

export function SerialDialog({ onClose }: { onClose: () => void }) {
  const [ports, setPorts] = useState<string[]>([]);
  const [path, setPath] = useState("");
  const [rate, setRate] = useState("115200");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    sessionsApi.serialPorts().then(
      (list) => {
        setPorts(list);
        // Adaptadores USB são quase sempre o que se quer.
        setPath((p) => p || (list.find((x) => /usb|acm/i.test(x)) ?? list[0] ?? ""));
      },
      (e) => setError(errorMessage(e)),
    );
  }, []);

  return (
    <Modal
      title={tr("Conexão serial", "Serial connection")}
      icon="plug"
      onClose={onClose}
      footer={
        <>
          <button onClick={onClose}>{tr("Cancelar", "Cancel")}</button>
          <button className="primary" form="serial-form" type="submit" disabled={!path.trim()}>
            {tr("Conectar", "Connect")}
          </button>
        </>
      }
    >
      <form
        id="serial-form"
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          onClose();
          openSerial(path.trim(), Number(rate));
        }}
      >
        <Field label={tr("Porta", "Port")} hint={ports.length === 0 ? tr("Nenhuma porta encontrada. Você pode digitar o caminho.", "No ports found. You can type the path.") : undefined}>
          <input value={path} onChange={(e) => setPath(e.target.value)} list="serial-ports" placeholder="/dev/ttyUSB0" />
          <datalist id="serial-ports">
            {ports.map((p) => (
              <option key={p} value={p} />
            ))}
          </datalist>
        </Field>
        <Field label={tr("Velocidade (baud)", "Speed (baud)")}>
          <Select value={rate} onChange={setRate} options={rates.map((r) => ({ value: String(r), label: String(r) }))} />
        </Field>
        {error && <p className="form-error">{error}</p>}
      </form>
    </Modal>
  );
}
