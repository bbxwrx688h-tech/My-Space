import { Autocomplete, Box, TextField } from '@mui/material';
import { useEffect, useState } from 'react';
import { DirectoryPerson } from '@shared/model';
import { endpoints } from '@app/shared/api/endpoints';
import { ErrorLine } from '@app/shared/ui/Fields';

export function InviteePicker({
  value,
  onChange,
}: {
  value: DirectoryPerson[];
  onChange: (people: DirectoryPerson[]) => void;
}) {
  const [search, setSearch] = useState('');
  const [results, setResults] = useState<DirectoryPerson[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!search.trim()) {
      setResults([]);
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    setResults([]);
    setLoading(true);
    // Ignore stale responses when a newer search has already been typed.
    const timer = setTimeout(() => {
      endpoints.people
        .search(search.trim())
        .then((people) => {
          if (!controller.signal.aborted) {
            setResults(people);
            setError('');
          }
        })
        .catch((reason: Error) => {
          if (!controller.signal.aborted) setError(reason.message);
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoading(false);
        });
    }, 250);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [search]);
  return (
    <Box>
      <Autocomplete
        multiple
        options={results}
        value={value}
        loading={loading}
        loadingText="מחפש משתמשים…"
        getOptionLabel={(person) => `${person.name} ${person.surname} · ${person.upn}`}
        isOptionEqualToValue={(option, person) => option.id === person.id}
        filterOptions={(options) => options}
        onChange={(_, people) => onChange(people)}
        onInputChange={(_, text, reason) => {
          if (reason === 'input' || reason === 'clear') setSearch(text);
        }}
        noOptionsText={search.trim() ? 'לא נמצאו משתמשים במערכת' : 'יש להקליד שם או כתובת דוא״ל'}
        renderInput={(params) => (
          <TextField {...params} label="הזמנת משתתפים" placeholder="חיפוש לפי שם או דוא״ל" />
        )}
      />
      <ErrorLine error={error} />
    </Box>
  );
}
