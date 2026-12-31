use std::fs;

use zed_extension_api::{
    self as zed,
    serde_json::{json, Value},
    settings::LspSettings,
    DownloadedFileType, LanguageServerId, LanguageServerInstallationStatus, Result,
};

const REPOSITORY: &str = "michaelmadell/InnoExtensions";
/// The release of the language server that this version of the extension uses.
const SERVER_VERSION: &str = "0.1.0";
const SERVER_NAME: &str = "innosetup-language-server";

struct InnoSetupExtension;

impl InnoSetupExtension {
    /// Downloads the server if needed, and returns the path of its script.
    fn installed_server(&self, id: &LanguageServerId) -> Result<String> {
        let directory = format!("{SERVER_NAME}-{SERVER_VERSION}");
        let script = format!("{directory}/server.js");
        if !is_file(&script) {
            zed::set_language_server_installation_status(
                id,
                &LanguageServerInstallationStatus::Downloading,
            );
            download_server(&directory)?;
            if !is_file(&script) {
                return Err(format!("the downloaded archive has no {script}"));
            }
            remove_other_versions(&directory);
        }
        let current = std::env::current_dir()
            .map_err(|error| format!("could not find the extension's folder: {error}"))?;
        Ok(native_path(&current.join(script).to_string_lossy()))
    }
}

fn is_file(path: &str) -> bool {
    fs::metadata(path).is_ok_and(|metadata| metadata.is_file())
}

fn download_server(directory: &str) -> Result<()> {
    let tag = format!("language-server-v{SERVER_VERSION}");
    let asset_name = format!("{SERVER_NAME}-{SERVER_VERSION}.tar.gz");
    let release = zed::github_release_by_tag_name(REPOSITORY, &tag).map_err(|error| {
        format!("could not find release {tag} of {REPOSITORY}: {error}. To use your own build, set lsp.{SERVER_NAME}.binary in the settings")
    })?;
    let asset = release
        .assets
        .iter()
        .find(|asset| asset.name == asset_name)
        .ok_or_else(|| format!("release {tag} has no file {asset_name}"))?;
    zed::download_file(&asset.download_url, directory, DownloadedFileType::GzipTar)
        .map_err(|error| format!("could not download {asset_name}: {error}"))
}

/// Old versions only take up space, so failing to delete one is not an error.
fn remove_other_versions(directory: &str) {
    let Ok(entries) = fs::read_dir(".") else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if name.starts_with(SERVER_NAME) && name != directory {
            fs::remove_dir_all(entry.path()).ok();
        }
    }
}

/// On Windows, extensions see C:\folder as /C:/folder, which Node does not accept.
fn native_path(path: &str) -> String {
    match zed::current_platform().0 {
        zed::Os::Windows => path.trim_start_matches('/').to_string(),
        _ => path.to_string(),
    }
}

impl zed::Extension for InnoSetupExtension {
    fn new() -> Self {
        Self
    }

    fn language_server_command(
        &mut self,
        id: &LanguageServerId,
        worktree: &zed::Worktree,
    ) -> Result<zed::Command> {
        let settings = LspSettings::for_worktree(id.as_ref(), worktree)?;
        let binary = settings.binary;
        let path = binary.as_ref().and_then(|binary| binary.path.clone());
        let arguments = binary.as_ref().and_then(|binary| binary.arguments.clone());
        let env = binary
            .and_then(|binary| binary.env)
            .unwrap_or_default()
            .into_iter()
            .collect();
        let stdio = || vec!["--stdio".to_string()];

        if let Some(command) = path.or_else(|| {
            // Arguments without a path are for Node.
            arguments
                .is_none()
                .then(|| worktree.which(SERVER_NAME))
                .flatten()
        }) {
            return Ok(zed::Command {
                command,
                args: arguments.unwrap_or_else(stdio),
                env,
            });
        }

        let args = match arguments {
            Some(arguments) => arguments,
            None => vec![self.installed_server(id)?, "--stdio".to_string()],
        };
        Ok(zed::Command {
            command: zed::node_binary_path()?,
            args,
            env,
        })
    }

    fn language_server_initialization_options(
        &mut self,
        id: &LanguageServerId,
        worktree: &zed::Worktree,
    ) -> Result<Option<Value>> {
        let settings = LspSettings::for_worktree(id.as_ref(), worktree)?;
        Ok(settings.initialization_options.or(settings.settings))
    }

    fn language_server_workspace_configuration(
        &mut self,
        id: &LanguageServerId,
        worktree: &zed::Worktree,
    ) -> Result<Option<Value>> {
        let settings = LspSettings::for_worktree(id.as_ref(), worktree)?;
        // The server asks for the section "innosetup".
        Ok(settings
            .settings
            .map(|settings| json!({ "innosetup": settings })))
    }
}

zed::register_extension!(InnoSetupExtension);
