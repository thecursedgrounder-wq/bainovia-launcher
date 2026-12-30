mod catalog;
mod commands;
mod installer;
mod models;
mod process;
mod state;

use catalog::bundled_catalog;
use state::LauncherState;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let launcher_state = LauncherState::init(bundled_catalog());

    tauri::Builder::default()
        .manage(launcher_state)
        .invoke_handler(tauri::generate_handler![
            commands::get_launcher_snapshot,
            commands::refresh_catalog,
            commands::save_settings,
            commands::link_local_game,
            commands::unlink_game,
            commands::set_game_launch_args,
            commands::install_game,
            commands::cancel_install,
            commands::uninstall_game,
            commands::launch_game,
            commands::stop_game,
            commands::open_install_folder,
            commands::add_custom_game,
            commands::scan_game_saves,
            commands::read_save_file,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Bainovia Companion");
}
