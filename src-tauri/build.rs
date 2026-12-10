fn main() {
    tauri_build::build();
    // tauri-build embeds the app resource into binaries, not Cargo examples.
    // The explicit Windows probe also links common-controls-v6 consumers and
    // needs its own manifest before the Windows loader can enter Rust main.
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows")
        && std::env::var_os("CARGO_FEATURE_INSTANCE_TEST").is_some()
    {
        assert_eq!(
            std::env::var("CARGO_CFG_TARGET_ENV").as_deref(),
            Ok("msvc"),
            "The native instance probe requires the MSVC linker."
        );
        let manifest = std::path::Path::new(&std::env::var("CARGO_MANIFEST_DIR").unwrap())
            .join("tests/windows-instance.manifest");
        println!("cargo:rerun-if-changed=tests/windows-instance.manifest");
        println!("cargo:rustc-link-arg-examples=/MANIFEST:EMBED");
        println!(
            "cargo:rustc-link-arg-examples=/MANIFESTINPUT:{}",
            manifest.display()
        );
    }
}
