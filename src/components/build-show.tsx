/**
 * Round 48 (Bob: "have the food from their site sliding across the screen and other things associated with the
 * build") — what plays behind the progress ring while the looks are made.
 *
 * The site has already been read by then, so the browser holds its facts: photos, name, services, page titles.
 * Two bands drift across the screen: the site's own photos along the top, and the words we found (pages and
 * services) along the bottom. Nothing is fetched from our server for this; photos load straight from the
 * visitor's own site, and one that fails to load or turns out to be an icon is dropped without a gap.
 * No facts yet (the first seconds), no photos, or "reduce motion" switched on: the bands do not show or do not move.
 */
import { useMemo, useState } from "react";
import type { SiteFacts } from "@/lib/preview/types";
import { showPhotos, showWords } from "@/lib/build-show";

/** A band holds its items an even number of times, enough to span a wide screen, so the half-width slide loops cleanly. */
function looped<T>(items: T[]): T[] {
  const copies = items.length >= 10 ? 2 : items.length >= 5 ? 4 : 6;
  return Array.from({ length: copies }, () => items).flat();
}

export function BuildShow({ facts, photos: givenPhotos, words: givenWords }: { facts: SiteFacts | null; /** r56: while a chosen look is built, its own pictures and page names are shown. */ photos?: string[]; words?: string[] }) {
  const sitePhotos = useMemo(() => showPhotos(facts), [facts]);
  const siteWords = useMemo(() => showWords(facts), [facts]);
  const photos = givenPhotos ?? sitePhotos;
  const words = givenWords ?? siteWords;
  const minPhotos = givenPhotos ? 1 : 3;
  // A photo joins the band only once it has loaded and is a real picture, so the band never shows a broken tile.
  const [good, setGood] = useState<Record<string, boolean>>({});
  const ready = photos.filter((url) => good[url]);
  const mark = (url: string, ok: boolean) => setGood((g) => (g[url] === ok ? g : { ...g, [url]: ok }));

  return (
    <div aria-hidden="true" data-build-show className="pointer-events-none absolute inset-0 overflow-hidden">
      {/* Loaders: off-screen, they only decide which photos are fit to show. */}
      <div className="absolute size-0 overflow-hidden">
        {photos.map((url) =>
          good[url] === undefined ? (
            <img
              key={url}
              src={url}
              alt=""
              referrerPolicy="no-referrer"
              onLoad={(e) => mark(url, e.currentTarget.naturalWidth >= 240 && e.currentTarget.naturalHeight >= 160)}
              onError={() => mark(url, false)}
            />
          ) : null,
        )}
      </div>
      {ready.length >= minPhotos ? (
        <div className="absolute inset-x-0 top-[7%] sm:top-[9%]" data-build-photos>
          <div className="build-band" style={{ animationDuration: `${Math.max(28, ready.length * 7)}s` }}>
            {looped(ready).map((url, i) => (
              <img key={`${url}-${i}`} src={url} alt="" referrerPolicy="no-referrer" className="build-photo" />
            ))}
          </div>
        </div>
      ) : words.length >= 6 ? (
        // r53: no photos to show (a brand-new site): the ideas drift along the top as well, the other way.
        <div className="absolute inset-x-0 top-[7%] sm:top-[9%]" data-build-words-top>
          <div className="build-band" style={{ animationDuration: `${Math.max(34, words.length * 6)}s` }}>
            {looped([...words].reverse()).map((word, i) => (
              <span key={`${word}-${i}`} className="build-word">
                {word}
              </span>
            ))}
          </div>
        </div>
      ) : null}
      {words.length >= 3 ? (
        <div className="absolute inset-x-0 bottom-[6%] sm:bottom-[8%]" data-build-words>
          <div className="build-band build-band-back" style={{ animationDuration: `${Math.max(30, words.length * 5)}s` }}>
            {looped(words).map((word, i) => (
              <span key={`${word}-${i}`} className="build-word">
                {word}
              </span>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
