import { useState } from "react";
import { useDialogs, type DialogRequest } from "../state/dialogsStore";
import { Modal } from "./Modal";

/** Renderiza o diálogo pendente do `dialogsStore`. */
export function DialogHost() {
  const current = useDialogs((s) => s.current);
  const answer = useDialogs((s) => s.answer);
  if (!current) return null;
  // `key` força estado novo a cada pedido.
  return <DialogView key={current.id} request={current.request} answer={answer} />;
}

function DialogView({ request, answer }: { request: DialogRequest; answer: (v: unknown) => void }) {
  const [text, setText] = useState(request.type === "text" ? (request.initial ?? "") : "");
  const [remember, setRemember] = useState(true);
  const cancel = () => answer(null);

  switch (request.type) {
    case "secret": {
      const what = request.isPassphrase ? "passphrase da chave" : "senha";
      return (
        <Modal
          title={request.retry ? `Tente de novo: ${what}` : `Digite a ${what}`}
          icon="lock"
          onClose={cancel}
          footer={
            <>
              <button onClick={cancel}>Cancelar</button>
              <button className="primary" form="secret-form" type="submit">
                Conectar
              </button>
            </>
          }
        >
          <form
            id="secret-form"
            onSubmit={(e) => {
              e.preventDefault();
              answer({ secret: text, remember });
            }}
          >
            {request.retry && <p className="hint error-text">O servidor recusou a última tentativa.</p>}
            <label className="field">
              <span>
                {request.isPassphrase ? "Passphrase" : "Senha"} para <strong>{request.hostLabel}</strong>
              </span>
              <input type="password" autoComplete="off" value={text} onChange={(e) => setText(e.target.value)} />
            </label>
            <label className="check">
              <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
              Guardar no cofre do sistema (keychain)
            </label>
          </form>
        </Modal>
      );
    }
    case "trustHostKey":
      return (
        <Modal
          title="Servidor novo"
          icon="shield"
          width={500}
          onClose={cancel}
          footer={
            <>
              <button onClick={cancel}>Cancelar</button>
              <button className="primary" onClick={() => answer(true)}>
                Confiar e conectar
              </button>
            </>
          }
        >
          <p>
            É a primeira conexão com <strong>{request.host}:{request.port}</strong>. Confira se a impressão digital
            abaixo é a do servidor antes de continuar.
          </p>
          <div className="fingerprint">
            <span>{request.algorithm}</span>
            <code>{request.fingerprint}</code>
          </div>
        </Modal>
      );
    case "hostKeyChanged":
      return (
        <Modal
          title="A chave do servidor mudou"
          tone="danger"
          icon="alert"
          width={500}
          onClose={cancel}
          footer={
            <button className="primary" onClick={cancel}>
              Entendi
            </button>
          }
        >
          <p>
            A chave apresentada por <strong>{request.host}:{request.port}</strong> é diferente da que foi guardada.
            Isso pode ser uma reinstalação do servidor, ou alguém interceptando a conexão.
          </p>
          <div className="fingerprint">
            <span>{request.algorithm}</span>
            <code>{request.fingerprint}</code>
          </div>
          <p className="hint">
            A conexão foi bloqueada. Se você tem certeza de que a mudança é legítima, remova a chave antiga em
            "Servidores conhecidos" e conecte de novo.
          </p>
        </Modal>
      );
    case "text":
      return (
        <Modal
          title={request.title}
          onClose={cancel}
          footer={
            <>
              <button onClick={cancel}>Cancelar</button>
              <button className="primary" form="text-form" type="submit">
                OK
              </button>
            </>
          }
        >
          <form
            id="text-form"
            onSubmit={(e) => {
              e.preventDefault();
              answer(text.trim() || null);
            }}
          >
            <label className="field">
              <span>{request.label}</span>
              <input value={text} onChange={(e) => setText(e.target.value)} />
            </label>
          </form>
        </Modal>
      );
    case "confirm":
      return (
        <Modal
          title={request.title}
          tone={request.danger ? "danger" : "default"}
          icon={request.danger ? "trash" : undefined}
          onClose={cancel}
          footer={
            <>
              <button onClick={cancel}>Cancelar</button>
              <button className={request.danger ? "primary danger" : "primary"} onClick={() => answer(true)}>
                {request.confirmLabel ?? "Confirmar"}
              </button>
            </>
          }
        >
          <p>{request.message}</p>
        </Modal>
      );
  }
}
