{ pkgs ? import <nixpkgs> {} }:

let
  linuxFFmpeg = pkgs.stdenv.mkDerivation {
    name = "linux-ffmpeg-9.1-2";
    src = pkgs.fetchurl {
      url = "https://github.com/ErsatzTV/ErsatzTV-ffmpeg/releases/download/9.1-2/ffmpeg-n9.1-etv.2-linux64-gpl-9.1.tar.xz";
      sha256 = "sha256-g8ALcCqathc+TRxMuYjs2q6qyEiOPPQORXqF+is87Vs=";
    };
    installPhase = ''
      mkdir -p $out/bin
      find . -name 'ffmpeg' -executable -type f -exec cp {} $out/bin/ \;
      find . -name 'ffprobe' -executable -type f -exec cp {} $out/bin/ \;
    '';
  };
in

pkgs.mkShell {
  buildInputs = with pkgs; [
    nodejs_22
    (nodePackages.pnpm.override { nodejs = nodejs_22; })

    gcc
    gnumake
    python3

    sqlite
    git
    curl
    jq
  ]
  ++ pkgs.lib.optionals pkgs.stdenv.isLinux [ linuxFFmpeg ]
  ++ pkgs.lib.optionals pkgs.stdenv.isDarwin [ pkgs.ffmpeg_8 ];

  shellHook = ''
    echo "Tunarr dev environment"
    echo "  node: $(node --version)"
    echo "  pnpm: $(pnpm --version 2>/dev/null)"
    echo "  ffmpeg: $(ffmpeg -version 2>&1 | head -1)"
  '';
}
