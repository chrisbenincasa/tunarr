import { Plural } from '@lingui/react/macro';
import {
  getProgramDuration,
  getProgramRating,
  getProgramReleaseDate,
} from '@/helpers/programUtil';
import { Box, Tooltip, Typography, useTheme } from '@mui/material';
import { Link } from '@tanstack/react-router';
import {
  getChildCount,
  getChildItemType,
  type ProgramGrouping,
  type TerminalProgram,
} from '@tunarr/types';
import { capitalize, compact, isUndefined } from 'lodash-es';
import React, { useMemo } from 'react';
import Genres from './Genres';

type Props = {
  program: TerminalProgram | ProgramGrouping;
  time?: string | null;
};

export default function ProgramInfoBar({ program, time }: Props) {
  const theme = useTheme();

  const seasonTitle = useMemo(() => {
    if (program.type === 'episode' && program?.season?.uuid) {
      return (
        <Link
          to={`/media/$programType/$programId`}
          params={{
            programType: 'season',
            programId: program?.season?.uuid,
          }}
          resetScroll={true}
          color="inherit"
          style={{ textDecoration: 'none' }}
        >
          <Typography
            variant="body1"
            color={'text.primary'}
            sx={{
              fontWeight: 500,
              textDecoration: 'none',
              '&:hover': {
                textDecoration: 'underline',
              },
            }}
          >
            {program?.season?.title}
          </Typography>
        </Link>
      );
    } else if (program.type === 'season') {
      return (
        <Typography
          variant="body1"
          color={'text.primary'}
          sx={{ fontWeight: 500 }}
        >
          {program?.title}
        </Typography>
      );
    } else {
      return null;
    }
  }, [program]);

  const rating = useMemo(() => {
    const rating = getProgramRating(program);
    const queryStringValue = `rating = "${rating}"`;
    const searchParamsObject = {
      query: queryStringValue,
    };

    if (!rating) {
      return null;
    }

    return (
      <Link
        to="/search"
        search={searchParamsObject}
        className="genre-link"
        style={{ textDecoration: 'none' }}
        resetScroll={true}
      >
        <Typography
          color={'text.primary'}
          sx={{
            border: '1px solid #777',
            px: 1,
            py: 0.2,
            borderRadius: 4,
            fontSize: '0.75rem',
            fontWeight: 600,
            display: 'inline-flex',
            alignItems: 'center',
            userSelect: 'none',
            '&:hover': {
              opacity: 0.9,
              color: theme.palette.getContrastText(theme.palette.grey[700]),
              backgroundColor: theme.palette.grey[700],
            },
          }}
        >
          {rating}
        </Typography>
      </Link>
    );
  }, [program, theme.palette]);

  const duration = useMemo(() => {
    return getProgramDuration(program);
  }, [program]);

  const genres = useMemo(() => {
    return <Genres program={program} />;
  }, [program]);

  const date = useMemo(() => {
    return getProgramReleaseDate(program);
  }, [program]);

  const source = useMemo(() => {
    if (program.sourceType === 'local') {
      return (
        <Tooltip title={program.externalId}>
          <span>{capitalize(program.sourceType)}</span>
        </Tooltip>
      );
    }
    return capitalize(program.sourceType);
  }, [program]);

  const childCount = useMemo(() => {
    const count = getChildCount(program);

    if (isUndefined(count)) {
      return;
    }

    const itemType = getChildItemType(program.type);

    switch (itemType) {
      case 'season':
        return <Plural value={count} one="# season" other="# seasons" />;
      case 'episode':
        return <Plural value={count} one="# episode" other="# episodes" />;
      case 'album':
        return <Plural value={count} one="# album" other="# albums" />;
      case 'track':
        return <Plural value={count} one="# track" other="# tracks" />;
      default:
        return <Plural value={count} one="# item" other="# items" />;
    }
  }, [program]);

  const itemInfoBar = useMemo(() => {
    let sortOrder;

    switch (program.type) {
      case 'show':
        sortOrder = [childCount, date, rating, genres, source];
        break;
      case 'season':
        sortOrder = [seasonTitle, childCount, rating, genres, source];
        break;
      case 'episode':
        sortOrder = [seasonTitle, duration, rating, genres, source];
        break;
      case 'movie':
        sortOrder = [duration, rating, date, source];
        break;
      case 'artist':
        sortOrder = [childCount, genres, source];
        break;
      case 'album':
        sortOrder = [childCount, genres, source];
        break;
      case 'track':
        sortOrder = [duration, date, source];
        break;
      case 'other_video':
        sortOrder = [date, source];
        break;
      case 'music_video':
        sortOrder = [date, source];
        break;
      default:
        sortOrder = [duration, rating, source, genres];
    }
    return [time, ...sortOrder];
  }, [
    program,
    childCount,
    date,
    rating,
    genres,
    source,
    duration,
    time,
    seasonTitle,
  ]);

  const compacted = compact(itemInfoBar);
  return (
    <Box
      sx={{
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        rowGap: 0.5,
      }}
    >
      {compacted.map((chip, index) => (
        <React.Fragment key={index}>
          <Box sx={{ display: 'flex', alignItems: 'center' }}>{chip}</Box>
          {index < compacted.length - 1 && (
            <Box
              sx={{
                display: 'flex',
                alignItems: 'center',
                mx: 0.75,
                userSelect: 'none',
              }}
            >
              &bull;
            </Box>
          )}
        </React.Fragment>
      ))}
    </Box>
  );
}
