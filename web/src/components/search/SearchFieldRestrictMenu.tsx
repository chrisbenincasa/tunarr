import { Trans } from '@lingui/react/macro';
import {
  Checkbox,
  FormControlLabel,
  ListItemText,
  Menu,
  MenuItem,
} from '@mui/material';
import type { MediaSourceContentType } from '@tunarr/types';
import type { KeywordSearchField } from '@tunarr/types/schemas';
import { useMemo } from 'react';
import type { Nullable } from '../../types/util.ts';
import type { SearchRestrictGroup } from './searchFieldRestrict.ts';
import {
  getVisibleDefaultSearchRestrictKeys,
  getVisibleSearchRestrictGroups,
  isSearchRestrictGroupSelected,
} from './searchFieldRestrict.ts';

type Props = {
  anchor: Nullable<HTMLElement>;
  onClose: () => void;
  searchFields: ReadonlySet<KeywordSearchField>;
  onSearchFieldsChanged: (newFields: ReadonlySet<KeywordSearchField>) => void;
  mediaType?: MediaSourceContentType;
};

export const SearchFieldRestrictMenu = ({
  anchor,
  onClose,
  searchFields,
  onSearchFieldsChanged,
  mediaType,
}: Props) => {
  const visibleGroups = useMemo(
    () => getVisibleSearchRestrictGroups(mediaType),
    [mediaType],
  );

  const selectedVisibleGroupIds = useMemo(
    () =>
      new Set(
        visibleGroups
          .filter((group) => isSearchRestrictGroupSelected(group, searchFields))
          .map((group) => group.id),
      ),
    [visibleGroups, searchFields],
  );

  const visibleDefaultKeys = useMemo(
    () => getVisibleDefaultSearchRestrictKeys(mediaType),
    [mediaType],
  );

  const isDefaultSelection = useMemo(() => {
    const defaultGroupIds = visibleGroups
      .filter((group) => group.defaultSelected)
      .map((group) => group.id);
    return (
      defaultGroupIds.length === selectedVisibleGroupIds.size &&
      defaultGroupIds.every((id) => selectedVisibleGroupIds.has(id))
    );
  }, [visibleGroups, selectedVisibleGroupIds]);

  const isAllSelected = selectedVisibleGroupIds.size === visibleGroups.length;

  const handleToggleGroup = (group: SearchRestrictGroup, checked: boolean) => {
    if (!checked && selectedVisibleGroupIds.size <= 1) {
      return;
    }

    const next = new Set(searchFields);
    if (checked) {
      for (const key of group.keys) {
        next.add(key);
      }
    } else {
      for (const key of group.keys) {
        next.delete(key);
      }
    }
    onSearchFieldsChanged(next);
  };

  return (
    <Menu
      anchorEl={anchor}
      open={Boolean(anchor)}
      onClose={() => onClose()}
      slotProps={{
        list: {
          dense: true,
        },
      }}
    >
      <MenuItem
        disabled={isDefaultSelection}
        onClick={() => onSearchFieldsChanged(new Set(visibleDefaultKeys))}
      >
        <Trans>Reset</Trans>
      </MenuItem>
      <MenuItem
        disabled={isAllSelected}
        onClick={() =>
          onSearchFieldsChanged(
            new Set(visibleGroups.flatMap((group) => group.keys)),
          )
        }
      >
        <Trans>Select All</Trans>
      </MenuItem>
      {visibleGroups.map((group) => {
        const checked = selectedVisibleGroupIds.has(group.id);
        const isLastSelected = checked && selectedVisibleGroupIds.size <= 1;
        return (
          <MenuItem dense disableRipple disableTouchRipple key={group.id}>
            <FormControlLabel
              label={<ListItemText>{group.label}</ListItemText>}
              checked={checked}
              disabled={isLastSelected}
              onChange={(_, nextChecked) =>
                handleToggleGroup(group, nextChecked)
              }
              control={<Checkbox sx={{ py: 0 }} size="small" />}
            />
          </MenuItem>
        );
      })}
    </Menu>
  );
};
