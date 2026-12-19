import { call } from "./gateway";
import type { RemoteEntry } from "./types";

export const sftpApi = {
  home: (sessionId: string) => call<string>("sftp_home", { sessionId }),
  list: (sessionId: string, path: string) => call<RemoteEntry[]>("sftp_list", { sessionId, path }),
  download: (sessionId: string, remote: string, local: string) =>
    call<number>("sftp_download", { sessionId, remote, local }),
  upload: (sessionId: string, local: string, remote: string) =>
    call<number>("sftp_upload", { sessionId, local, remote }),
  mkdir: (sessionId: string, path: string) => call<void>("sftp_mkdir", { sessionId, path }),
  remove: (sessionId: string, path: string, isDir: boolean) => call<void>("sftp_remove", { sessionId, path, isDir }),
};
