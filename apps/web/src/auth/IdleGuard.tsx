import { useEffect, useRef, useState } from 'react';
import { AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { ACTIVITY_EVENTS, IDLE_WARNING_MS, idleRemaining, markActivity } from './idle';

/** Activity is written at most this often; the limit is minutes, so seconds don't matter. */
const WRITE_EVERY_MS = 5_000;
const CHECK_EVERY_MS = 1_000;

interface Props {
  /** Ends the session after the inactivity limit. */
  onExpire: () => void;
  /** Signs out now, from the warning. */
  onSignOut: () => void;
}

/**
 * While someone is signed in: records their activity, warns a minute before the inactivity
 * limit, and signs them out when it is reached. Activity in another tab counts too.
 */
export function IdleGuard({ onExpire, onSignOut }: Props) {
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);
  const lastWrite = useRef(0);
  const expired = useRef(false);

  useEffect(() => {
    markActivity();
    const onActivity = () => {
      const now = Date.now();
      if (now - lastWrite.current < WRITE_EVERY_MS) return;
      lastWrite.current = now;
      markActivity(now);
    };
    const check = () => {
      const remaining = idleRemaining();
      if (remaining <= 0) {
        if (!expired.current) {
          expired.current = true;
          onExpire();
        }
        return;
      }
      setSecondsLeft(remaining <= IDLE_WARNING_MS ? Math.ceil(remaining / 1000) : null);
    };
    for (const event of ACTIVITY_EVENTS) window.addEventListener(event, onActivity, { passive: true, capture: true });
    // Timers are slowed in background tabs; check again as soon as the tab is shown.
    const onVisible = () => document.visibilityState === 'visible' && check();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('storage', check);
    const timer = window.setInterval(check, CHECK_EVERY_MS);
    return () => {
      for (const event of ACTIVITY_EVENTS) window.removeEventListener(event, onActivity, { capture: true });
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('storage', check);
      window.clearInterval(timer);
    };
  }, [onExpire]);

  const stay = () => {
    lastWrite.current = Date.now();
    markActivity();
    setSecondsLeft(null);
  };

  return (
    <AlertDialog open={secondsLeft !== null} onOpenChange={(open) => !open && stay()}>
      <AlertDialogContent>
        <AlertDialogTitle>Are you still there?</AlertDialogTitle>
        <AlertDialogDescription>
          For security, you’ll be signed out in <strong className="tabular">{secondsLeft ?? 0}</strong> second
          {secondsLeft === 1 ? '' : 's'} because nothing has happened for a while. Anything you haven’t saved will be lost.
        </AlertDialogDescription>
        <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={onSignOut}>
            Sign out now
          </Button>
          <Button autoFocus onClick={stay}>
            Stay signed in
          </Button>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}
