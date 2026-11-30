import { Box, Button, Popover, Typography } from '@mui/material';
import { stackSx, buttonSx } from '../../shared/ui/layout';
import { Person } from '../../../../shared/model';
import { ErrorLine } from '../../shared/ui/Fields';
import { useAction } from '@app/shared/hooks/useAction';
import { roleLabels } from '../../shared/options';

export function Account({
  me,
  anchor,
  close,
  logout,
}: {
  me: Person;
  anchor: HTMLElement | null;
  close: () => void;
  logout: () => Promise<void>;
}) {
  const action = useAction();
  return (
    <Popover
      open
      anchorEl={anchor}
      onClose={close}
      anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
      transformOrigin={{ vertical: 'top', horizontal: 'left' }}
    >
      <Box sx={{ ...stackSx, p: 2, width: 340, maxWidth: '90vw' }}>
        <strong>
          {me.name} {me.surname}
        </strong>
        <Typography>
          <bdi>{me.upn}</bdi> · {me.site} · {roleLabels[me.role]}
        </Typography>
        {me.role === 'admin' && (
          <Button sx={buttonSx} href="#users" onClick={close}>
            ניהול משתמשים
          </Button>
        )}
        <ErrorLine error={action.error} />
        <Button sx={buttonSx} variant="outlined" onClick={() => action.run(logout)}>
          יציאה מהמערכת
        </Button>
      </Box>
    </Popover>
  );
}
