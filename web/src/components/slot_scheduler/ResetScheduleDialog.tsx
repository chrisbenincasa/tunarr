import { plural } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import {
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
} from '@mui/material';

type Props = {
  open: boolean;
  mode: 'channel' | 'slot';
  linkedSlotCount?: number;
  isPending?: boolean;
  onConfirm: () => void;
  onClose: () => void;
};

export function ResetScheduleDialog({
  open,
  mode,
  linkedSlotCount = 1,
  isPending = false,
  onConfirm,
  onClose,
}: Props) {
  const otherLinkedCount = Math.max(0, linkedSlotCount - 1);

  return (
    <Dialog open={open} onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>
        {mode === 'channel' ? (
          <Trans>Reset schedule?</Trans>
        ) : (
          <Trans>Start slot over?</Trans>
        )}
      </DialogTitle>
      <DialogContent>
        <DialogContentText>
          {mode === 'channel' ? (
            <Trans>
              This resets every slot back to the beginning and picks a new
              random seed. The program currently on air stays, and everything
              after it is rebuilt.
            </Trans>
          ) : otherLinkedCount > 0 ? (
            plural(otherLinkedCount, {
              one: 'This slot shares its place with # other linked slot. All linked slots will start over together after the program currently on air. Other slots keep their places.',
              other:
                'This slot shares its place with # other linked slots. All linked slots will start over together after the program currently on air. Other slots keep their places.',
            })
          ) : (
            <Trans>
              This slot will start over from the beginning after the program
              currently on air. Other slots keep their places.
            </Trans>
          )}
        </DialogContentText>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={isPending}>
          <Trans>Cancel</Trans>
        </Button>
        <Button
          variant="contained"
          color="warning"
          disabled={isPending}
          onClick={() => {
            onConfirm();
            onClose();
          }}
        >
          {mode === 'channel' ? (
            <Trans>Reset schedule</Trans>
          ) : (
            <Trans>Start over</Trans>
          )}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
