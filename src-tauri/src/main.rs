#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod ecu;
mod rom;
mod serial;
mod commands;

fn main() {
    let sessions = serial::EcuSessionManager::default();
    sessions.start_disconnect_monitor();

    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .manage(sessions)
        .invoke_handler(tauri::generate_handler![
            commands::list_ports,
            commands::connect_ecu,
            commands::disconnect_ecu,
            commands::get_connection_status,
            commands::read_rom,
            commands::write_rom,
            commands::calculate_cc,
            commands::get_ecu_info,
            commands::reset_flash_count
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
