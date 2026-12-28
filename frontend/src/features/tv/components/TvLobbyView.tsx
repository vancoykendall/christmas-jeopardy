import { QrCode, Smartphone, Users } from "lucide-react";
import { ChristmasQrCode } from "@/components/festive/ChristmasQrCode";
import { isFestiveTheme, type DisplayThemeId } from "@/styles/themes";
import type { GameData, NetworkInfo, Player } from "@/types";

interface TvLobbyViewProps {
  game: GameData;
  network: NetworkInfo;
  players: Player[];
  snowEnabled: boolean;
  theme?: DisplayThemeId;
  onOpenHostModal: () => void;
}

export function TvLobbyView({
  game,
  network,
  players,
  snowEnabled,
  theme = "christmas",
  onOpenHostModal,
}: TvLobbyViewProps) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-5">
      <div className="text-center">
        <h1 className="font-display text-5xl leading-none font-bold tracking-tight text-white drop-shadow-[0_6px_14px_rgba(0,0,0,0.45)] sm:text-6xl lg:text-7xl">
          {isFestiveTheme(theme) ? (
            <>
              {game.title} <span className="text-gold">{game.titleAccent}</span>
            </>
          ) : (
            <span className="text-gold">Jeopardy!</span>
          )}
        </h1>
        {game.subtitle && (
          <p className="mt-2 text-base font-bold text-sage-bright drop-shadow-[0_2px_6px_rgba(0,0,0,0.45)] sm:text-lg">
            {game.subtitle}
          </p>
        )}
      </div>

      <div className="relative w-full max-w-4xl rounded-3xl border-2 border-gold/55 bg-pine-surface/88 px-7 py-6 shadow-[0_24px_70px_rgba(0,0,0,0.55)] backdrop-blur sm:px-9 sm:py-7">
        <div className="grid grid-cols-1 items-center gap-7 md:grid-cols-[240px_minmax(0,1fr)] lg:grid-cols-[270px_minmax(0,1fr)]">
          <div className="mx-auto flex w-full max-w-[240px] flex-col items-center gap-2 md:max-w-none">
            <ChristmasQrCode
              url={network.buzzerUrl}
              snowEnabled={snowEnabled}
              theme={theme}
              className="w-full"
            />
            <span className="text-xs font-extrabold tracking-[0.14em] text-gold-light uppercase">
              Scan with Phone Camera
            </span>
          </div>

          <div className="flex flex-col items-center text-center md:items-start md:text-left">
            <div className="mb-2 inline-flex items-center gap-2 rounded-full border border-gold/35 bg-board-cat-via/45 px-3.5 py-1 text-xs font-extrabold tracking-[0.15em] text-gold-light uppercase">
              <Smartphone className="h-3.5 w-3.5" />
              Join on Home Wi-Fi
            </div>
            <p className="text-base font-semibold text-sage sm:text-lg">
              Connect to the home Wi-Fi, scan the code, or open:
            </p>

            <div className="mt-3 inline-block max-w-full break-all rounded-2xl border-2 border-gold/80 bg-stage-well px-5 py-2.5 font-mono text-[clamp(1rem,2vw,1.55rem)] font-black tracking-tight text-gold-light shadow-[0_10px_24px_rgba(0,0,0,0.42)]">
              {network.buzzerUrl}
            </div>

            <div className="mt-5 w-full">
              <div className="mb-2 flex items-center justify-center gap-2 text-xs font-extrabold tracking-[0.15em] text-sage-muted uppercase md:justify-start">
                <Users className="h-4 w-4 text-gold" />
                <span>Connected Players ({players.length})</span>
              </div>
              <div
                className={`flex min-h-20 max-h-48 flex-wrap items-center justify-center overflow-y-auto rounded-2xl border border-dashed border-gold/35 bg-black/20 md:justify-start ${
                  players.length >= 7 ? "gap-1.5 p-2.5" : "gap-2.5 p-3.5"
                }`}
              >
                {players.length === 0 ? (
                  <span className="text-base font-semibold text-sage-muted italic">
                    Waiting for players to connect…
                  </span>
                ) : (
                  players.map((p) => {
                    const compact = players.length >= 7;
                    return (
                      <div
                        key={p.id}
                        className={`flex items-center rounded-full border font-extrabold shadow-[0_6px_14px_rgba(0,0,0,0.4)] ${
                          compact ? "gap-1.5 px-3 py-1 text-sm" : "gap-2 px-4 py-1.5 text-lg"
                        } ${
                          p.online
                            ? "lobby-player-pill-online"
                            : "border-amber-400/35 bg-pine-card/85 text-sage/80"
                        }`}
                      >
                        <span
                          title={p.online ? "Connected" : "Offline"}
                          className={`shrink-0 rounded-full ${compact ? "h-2 w-2" : "h-2.5 w-2.5"} ${
                            p.online ? "bg-emerald-400" : "bg-amber-400/75"
                          }`}
                        />
                        <span className={`leading-none ${compact ? "text-lg" : "text-2xl"}`}>
                          {p.avatar}
                        </span>
                        <span>{p.name}</span>
                        {!p.online && (
                          <span className="rounded-full border border-amber-400/35 bg-amber-950/65 px-2 py-0.5 text-[10px] font-black tracking-wide text-amber-200 uppercase">
                            Offline
                          </span>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="-mt-2 flex w-full max-w-4xl justify-end">
        <button
          type="button"
          onClick={onOpenHostModal}
          className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-pine-deep/45 px-3 py-1 text-[11px] font-bold tracking-wide text-sage-muted/70 backdrop-blur-sm transition hover:border-gold/45 hover:bg-pine-surface/85 hover:text-gold-light cursor-pointer"
        >
          <QrCode className="h-3.5 w-3.5" />
          <span>Host Link</span>
        </button>
      </div>
    </div>
  );
}
