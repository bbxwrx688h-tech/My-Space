import {
  Autocomplete,
  Box,
  Button,
  InputBase,
  NativeSelect,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TablePagination,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { useEffect, useState } from 'react';
import { Person } from '@shared/model';
import type { AssignableRole } from '@shared/model';
import { endpoints } from '../../shared/api/endpoints';
import { buttonSx, panelSx, selectSx, textInputSx } from '../../shared/ui/layout';
import { ErrorLine, Field } from '../../shared/ui/Fields';
import { useAction } from '@app/shared/hooks/useAction';
import { assignableRoleOptions } from '../../shared/options';

export function Users() {
  const [users, setUsers] = useState<Person[]>([]);
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const action = useAction();

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    endpoints.users
      .list()
      .then((result) => {
        if (!controller.signal.aborted) setUsers(result);
      })
      .catch((reason: Error) => {
        if (!controller.signal.aborted) setError(reason.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => {
      controller.abort();
    };
  }, [revision]);

  // The directory contains all registered employees. Search the loaded snapshot
  // locally so typing does not create a request for every character.
  const terms = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const filtered = users.filter((person) => {
    const text = `${person.name} ${person.surname} ${person.upn}`.toLocaleLowerCase();
    return terms.every((term) => text.includes(term));
  });
  const pageSize = 20;
  return (
    <Box>
      <Box
        sx={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 2,
          mb: 3,
        }}
      >
        <Typography variant="h1">ניהול משתמשים</Typography>
        <Button
          sx={buttonSx}
          variant="outlined"
          disabled={loading || action.busy}
          onClick={() => {
            setPage(0);
            setRevision((previous) => previous + 1);
          }}
        >
          רענון רשימה
        </Button>
      </Box>
      <Box sx={{ ...panelSx, mb: 2, maxWidth: 480 }}>
        <Field label="חיפוש לפי שם או כתובת דוא״ל">
          <InputBase
            sx={textInputSx}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setPage(0);
            }}
            placeholder="שם פרטי, שם משפחה או דוא״ל"
          />
        </Field>
      </Box>
      <ErrorLine error={error || action.error} />
      <Box sx={{ ...panelSx, p: 0, overflow: 'hidden' }}>
        {loading ? (
          <Typography sx={{ p: 3 }}>טוען משתמשים…</Typography>
        ) : error ? (
          <Typography sx={{ p: 3 }}>
            לא ניתן לטעון את רשימת המשתמשים. יש לרענן את הרשימה.
          </Typography>
        ) : filtered.length === 0 ? (
          <Typography sx={{ p: 3 }}>
            {query.trim() ? 'לא נמצאו משתמשים התואמים לחיפוש.' : 'עדיין אין עובדים רשומים.'}
          </Typography>
        ) : (
          <>
            <TableContainer>
              <Table aria-label="משתמשים">
                <TableHead>
                  <TableRow>
                    <TableCell>שם</TableCell>
                    <TableCell>דוא״ל</TableCell>
                    <TableCell>אתר</TableCell>
                    <TableCell>תפקיד</TableCell>
                    <TableCell>ממונה</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {filtered.slice(page * pageSize, (page + 1) * pageSize).map((person) => (
                    <TableRow key={person.id}>
                      <TableCell>
                        {person.name} {person.surname}
                      </TableCell>
                      <TableCell>
                        <bdi>{person.upn}</bdi>
                      </TableCell>
                      <TableCell>{person.site || '—'}</TableCell>
                      <TableCell>
                        <NativeSelect
                          disableUnderline
                          sx={{ ...selectSx, width: 'auto', minWidth: 130, ...buttonSx }}
                          inputProps={{
                            'aria-label': `תפקיד ${person.name} ${person.surname} ${person.upn}`,
                          }}
                          value={person.role}
                          disabled={action.busy}
                          onChange={(event) => {
                            const role = event.target.value as AssignableRole;
                            void action.run(async () => {
                              await endpoints.users.setRole({ personId: person.id, role });
                              setUsers((previous) =>
                                previous.map((user) =>
                                  user.id === person.id
                                    ? { ...user, role, supervisorId: null }
                                    : user,
                                ),
                              );
                            });
                          }}
                        >
                          {assignableRoleOptions.map((option) => (
                            <option key={option.value} value={option.value}>
                              {option.label}
                            </option>
                          ))}
                        </NativeSelect>
                      </TableCell>
                      <TableCell>
                        {(person.role === 'user' || person.role === 'manager') && (
                          <Autocomplete
                            size="small"
                            sx={{ minWidth: 220 }}
                            options={users.filter(
                              (user) => user.role === (person.role === 'user' ? 'manager' : 'boss'),
                            )}
                            value={users.find((user) => user.id === person.supervisorId) ?? null}
                            getOptionLabel={(user) => `${user.name} ${user.surname} · ${user.upn}`}
                            isOptionEqualToValue={(option, value) => option.id === value.id}
                            disabled={action.busy}
                            renderInput={(params) => <TextField {...params} label="חיפוש ממונה" />}
                            onChange={(_, supervisor) => {
                              const supervisorId = supervisor?.id ?? null;
                              void action.run(async () => {
                                await endpoints.users.setSupervisor({
                                  personId: person.id,
                                  supervisorId,
                                });
                                setUsers((previous) =>
                                  previous.map((user) =>
                                    user.id === person.id ? { ...user, supervisorId } : user,
                                  ),
                                );
                              });
                            }}
                          />
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
            <TablePagination
              component="div"
              count={filtered.length}
              page={page}
              rowsPerPage={pageSize}
              rowsPerPageOptions={[]}
              onPageChange={(_, next) => setPage(next)}
              labelDisplayedRows={({ from, to, count }) => `${from}–${to} מתוך ${count}`}
            />
          </>
        )}
      </Box>
    </Box>
  );
}
