import React, { useCallback, useEffect, useState } from 'react';
import { checkForUpdate, kstDate, openDownloadPage, type UpdateResult } from '../../lib/appUpdate';

/**
 * 구름 자비스 업데이트 배너 — 공개 저장소(tenhsy-max/grum-jarvis)의 최신 빌드를 실제로 확인한다.
 * 새 빌드가 있을 때만 "새 버전이 있어요" + "다운로드 페이지 열기" 배너를 띄운다.
 * 확인 실패(오프라인·레이트리밋)는 조용히 넘어간다: 자동 팝업으로 귀찮게 하지 않는다.
 * 수동 확인(설정 화면의 "업데이트 확인")은 appUpdate.checkForUpdate() 를 직접 불러 결과를 보여 준다.
 */

const CHECK_INTERVAL_MS = 30 * 60 * 1000; // 30 minutes
const DISABLED_KEY = 'oj-auto-update-disabled';

export function isAutoUpdateDisabled(): boolean {
  try {
    return localStorage.getItem(DISABLED_KEY) === '1';
  } catch {
    return false;
  }
}

export function setAutoUpdateDisabled(disabled: boolean): void {
  try {
    if (disabled) {
      localStorage.setItem(DISABLED_KEY, '1');
    } else {
      localStorage.removeItem(DISABLED_KEY);
    }
  } catch {
    /* private mode: the choice just does not persist */
  }
}

export function UpdateChecker() {
  const [result, setResult] = useState<UpdateResult | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [opened, setOpened] = useState(false);

  const tick = useCallback(async (alive: () => boolean) => {
    const r = await checkForUpdate();
    if (!alive()) return;
    setResult(r);
    if (r.ok && r.available) setDismissed(false);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (isAutoUpdateDisabled()) return;

    // Local dev escape hatch: skip the 30-min poll if explicitly disabled.
    const noUpdater = (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_OPENJARVIS_NO_UPDATER;
    if (noUpdater === '1' || noUpdater === 'true') return;

    let alive = true;
    void tick(() => alive);
    const interval = setInterval(() => void tick(() => alive), CHECK_INTERVAL_MS);
    return () => {
      alive = false;
      clearInterval(interval);
    };
  }, [tick]);

  if (dismissed || !result || !result.ok || !result.available) return null; // 실패는 조용히 넘어간다
  const latest = result.latest;
  const when = kstDate(latest.date);

  return (
    <div style={styles.banner} role="status" aria-live="polite">
      <div style={styles.row}>
        <span>
          새 버전이 있어요 · <strong>{latest.version}</strong>
          {when && <span style={styles.date}> · {when}</span>}
        </span>
        <div style={styles.actions}>
          <button
            style={styles.primaryBtn}
            onClick={() => {
              void openDownloadPage(latest.url).then((ok) => ok && setOpened(true));
            }}
          >
            {opened ? '브라우저에서 열었어요' : '다운로드 페이지 열기'}
          </button>
          <button style={styles.secondaryBtn} onClick={() => setDismissed(true)}>
            나중에
          </button>
        </div>
      </div>
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  banner: {
    padding: '10px 24px',
    backgroundColor: '#181825',
    borderBottom: '1px solid #313244',
  },
  row: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '16px',
    fontSize: '13px',
  },
  date: { color: '#a6adc8', fontSize: '12px' },
  actions: {
    display: 'flex',
    gap: '8px',
    alignItems: 'center',
  },
  primaryBtn: {
    padding: '4px 14px',
    border: 'none',
    borderRadius: '4px',
    backgroundColor: '#89b4fa',
    color: '#1e1e2e',
    fontSize: '12px',
    fontWeight: 600,
    cursor: 'pointer',
  },
  secondaryBtn: {
    padding: '4px 14px',
    border: '1px solid #45475a',
    borderRadius: '4px',
    backgroundColor: 'transparent',
    color: '#a6adc8',
    fontSize: '12px',
    cursor: 'pointer',
  },
};
