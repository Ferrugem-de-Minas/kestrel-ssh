// Esconde o console extra no Windows em builds de release.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // `kestrel mcp`: o servidor MCP do terminal, no lugar da janela.
    if std::env::args().nth(1).as_deref() == Some("mcp") {
        return kestrel_lib::mcp::stdio();
    }
    kestrel_lib::run()
}
