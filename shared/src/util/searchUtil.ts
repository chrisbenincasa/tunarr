import type {
  MediaSourceContentType,
  ProgramLike,
  TupleToUnion,
} from '@tunarr/types';
import type {
  NumericOperators,
  SearchField,
  SearchFilter,
  SearchFilterOperatorNode,
  SearchFilterValueNode,
  StringOperators,
  StringSearchField,
} from '@tunarr/types/schemas';
import type { TokenType } from 'chevrotain';
import { createToken, EmbeddedActionsParser, Lexer } from 'chevrotain';
import dayjs from 'dayjs';
import customParseFormat from 'dayjs/plugin/customParseFormat.js';
import { has, head, identity, isArray, isNumber } from 'lodash-es';
import type {
  Dictionary,
  NonEmptyArray,
  StrictExclude,
  StrictOmit,
} from 'ts-essentials';
import { match, P } from 'ts-pattern';
import type { MediaSourceId } from '../index.js';
import { emptyStringToNull, isNonEmptyString } from './index.js';
import { inConstArr, invert } from './seq.js';

dayjs.extend(customParseFormat);

const Integer = createToken({ name: 'Integer', pattern: /\d+/ });

const FloatingPoint = createToken({
  name: 'FloatingPoint',
  pattern: /\d+\.\d+/,
});

const Identifier = createToken({
  name: 'Identifier',
  pattern: /[a-zA-Z0-9-]+/,
});

const StringChars = createToken({
  name: 'StringChars',
  pattern: /[^"\\{]+/,
});

const FactedStringFields = [
  'type',
  'genre',
  'rating',
  'actor',
  'director',
  'writer',
  'studio',
  'video_codec',
  'audio_codec',
  'tags',
  'show_tags',
  'show_studio',
  'show_genre',
  'audio_language',
  'subtitle_language',
  'video_dynamic_range',
  'media_source_name',
  'library_name',
  'country',
  'collection',
] as const;

const StringFields = [
  ...FactedStringFields,
  'media_source_id',
  'library_id',
  'title',
  'show_title',
  'season_title',
  'audio_title',
  'subtitle_title',
  'summary',
  'tagline',
] as const;

const StringField = createToken({
  name: 'StringField',
  pattern: new RegExp(StringFields.join('|')),
  longer_alt: Identifier,
});

const DateFields = ['release_date', 'added_date'] as const;

const DateField = createToken({
  name: 'DateField',
  pattern: new RegExp(DateFields.join('|')),
  longer_alt: Identifier,
});

const NumericFields = [
  'duration',
  'minutes',
  'seconds',
  'video_bit_depth',
  'video_height',
  'video_width',
  'audio_channels',
  'release_year',
  'year',
  'season',
  'audience_rating',
  'critic_rating',
] as const;

const NumericField = createToken({
  name: 'NumericField',
  pattern: new RegExp(NumericFields.join('|')),
  longer_alt: Identifier,
});

const WhiteSpace = createToken({
  name: 'WhiteSpace',
  pattern: /\s+/,
  group: Lexer.SKIPPED,
});

const Comma = createToken({
  name: 'Comma',
  pattern: /,/,
});

const CombineAnd = createToken({
  name: 'CombineAnd',
  pattern: /AND/i,
  longer_alt: Identifier,
});

const CombineOr = createToken({
  name: 'CombineOr',
  pattern: /OR/i,
  longer_alt: Identifier,
});

const OpenParenGroup = createToken({
  name: 'OpenParenGroup',
  pattern: /\(/,
});

const CloseParenGroup = createToken({
  name: 'CloseParenGroup',
  pattern: /\)/,
});

const OpenArray = createToken({
  name: 'OpenArray',
  pattern: /\[/,
});

const CloseArray = createToken({
  name: 'CloseArray',
  pattern: /]/,
});

const OpenQuote = createToken({
  name: 'Quote',
  pattern: /"/,
  push_mode: 'stringMode',
});

const CloseQuote = createToken({
  name: 'Quote',
  pattern: /"/,
  pop_mode: true,
});

const EqOperator = createToken({ name: 'EqOperator', pattern: /:|=/ });

const NeqOperator = createToken({ name: 'NeqOperator', pattern: /!=/ });

const NotContainsOperator = createToken({
  name: 'NotContainsOperator',
  pattern: /!~/,
});

const ContainsOperator = createToken({
  name: 'ContainsOperator',
  pattern: /~/,
});

const LessThanOrEqualOperator = createToken({
  name: 'LTEOperator',
  pattern: /<=/,
});
const LessThanOperator = createToken({ name: 'LTOperator', pattern: /</ });

const GreaterThanOrEqualOperator = createToken({
  name: 'GTEOperator',
  pattern: />=/,
});
const GreaterThanOperator = createToken({ name: 'GTOperator', pattern: />/ });

const NotInTheLastOperator = createToken({
  name: 'NotInTheLastOperator',
  pattern: /notinthelast/i,
  longer_alt: Identifier,
});

const InTheLastOperator = createToken({
  name: 'InTheLastOperator',
  pattern: /inthelast/i,
  longer_alt: Identifier,
});

const RelativeDateUnit = createToken({
  name: 'RelativeDateUnit',
  pattern: /days?|weeks?|months?|years?/i,
  longer_alt: Identifier,
});

const NotOperator = createToken({ name: 'NotOperator', pattern: /not/i });

const InOperator = createToken({ name: 'InOperator', pattern: /in/i });

const BetweenOperator = createToken({
  name: 'BetweenOperator',
  pattern: /between/i,
});

const allTokens = [
  WhiteSpace,
  Comma,
  OpenArray,
  CloseArray,
  OpenParenGroup,
  CloseParenGroup,
  OpenQuote,
  CombineAnd,
  CombineOr,
  LessThanOrEqualOperator,
  GreaterThanOrEqualOperator,
  EqOperator,
  NeqOperator,
  LessThanOperator,
  GreaterThanOperator,
  // Relative date operators must precede Not/In to avoid partial matches
  NotInTheLastOperator,
  InTheLastOperator,
  NotOperator,
  InOperator,
  BetweenOperator,
  NotContainsOperator,
  ContainsOperator,
  // Order matters here. float is more specific
  // than int.
  FloatingPoint,
  Integer,
  // Fields
  StringField,
  DateField,
  NumericField,
  // Relative date units must precede Identifier
  RelativeDateUnit,
  // Catch all
  Identifier,
];

const SearchExpressionLexer = new Lexer({
  modes: {
    stringMode: [WhiteSpace, CloseQuote, StringChars],
    normalMode: allTokens,
  },
  defaultMode: 'normalMode',
});

const StringOps = [
  '=',
  '!=',
  '<',
  '<=',
  'in',
  'not in',
  'contains',
  'not contains',
] as const;
type StringOps = TupleToUnion<typeof StringOps>;
const NumericOps = ['=', '!=', '<', '<=', '>', '>=', 'between'] as const;
type NumericOps = TupleToUnion<typeof NumericOps>;
const DateOps = [
  '=',
  '<',
  '<=',
  '>',
  '>=',
  'between',
  'inthelast',
  'notinthelast',
] as const;
type DateOps = TupleToUnion<typeof DateOps>;

const StringOpToApiType = {
  '<': 'starts with',
  '<=': 'starts with',
  '!=': '!=',
  '=': '=',
  contains: 'contains',
  'not contains': 'not contains',
  in: 'in',
  'not in': 'not in',
} satisfies Record<StringOps, StringOperators>;

const NumericOpToApiType = {
  '!=': '!=',
  '<': '<',
  '<=': '<=',
  '=': '=',
  '>': '>',
  '>=': '>=',
  // This depends on inclusivity
  between: 'to',
} satisfies Record<NumericOps, NumericOperators>;

export type SearchGroup = {
  type: 'search_group';
  clauses: SearchClause[];
};

export type SingleStringSearchQuery = {
  type: 'single_query';
  field: string;
  op: StringOps;
  value: string | NonEmptyArray<string>;
  negate?: boolean;
};

export type SingleNumericQuery =
  | {
      type: 'single_numeric_query';
      field: string;
      op: StrictExclude<NumericOps, 'between'>;
      value: number;
    }
  | {
      type: 'single_numeric_query';
      op: 'between';
      field: string;
      value: [number, number];
      includeLow: boolean;
      includeHigher: boolean;
    };

export type RelativeDateValue = {
  amount: number;
  unit: 'day' | 'week' | 'month' | 'year';
};

export type SingleDateSearchQuery =
  | {
      type: 'single_date_query';
      field: string;
      op: StrictExclude<DateOps, 'between' | 'inthelast' | 'notinthelast'>;
      value: string;
    }
  | {
      type: 'single_date_query';
      op: 'between';
      field: string;
      value: [string, string];
      includeLow: boolean;
      includeHigher: boolean;
    }
  | {
      type: 'single_date_query';
      field: string;
      op: 'inthelast' | 'notinthelast';
      value: RelativeDateValue;
    };

export type SingleSearch =
  | SingleNumericQuery
  | SingleStringSearchQuery
  | SingleDateSearchQuery;

export type SearchClause =
  | SearchGroup
  | SingleStringSearchQuery
  | SingleSearch
  | BinarySearchClause;

export type BinarySearchClause = {
  type: 'binary_clause';
  lhs: SearchClause;
  op: 'and' | 'or';
  rhs: SearchClause;
};

export const virtualFieldToIndexField: Record<string, string> = {
  genre: 'genres.name',
  actor: 'actors.name',
  writer: 'writer.name',
  director: 'director.name',
  studio: 'studio.name',
  year: 'originalReleaseYear',
  release_date: 'originalReleaseDate',
  added_date: 'addedAt',
  release_year: 'originalReleaseYear',
  // these get mapped to the duration field and their
  // values get converted to the appropriate units
  minutes: 'duration',
  seconds: 'duration',
  // This isn't really true, since this could map to multiple fields
  // TODO: Make grouping-tyhpe specific subdocs
  show_genre: 'grandparent.genres',
  show_title: 'grandparent.title',
  season_title: 'parent.title',
  show_tags: 'grandparent.tags',
  show_studio: 'grandparent.studio',
  grandparent_genre: 'grandparent.genres',
  video_bit_depth: 'videoBitDepth',
  video_codec: 'videoCodec',
  video_height: 'videoHeight',
  video_width: 'videoWidth',
  audio_language: 'audioLanguages',
  subtitle_language: 'subtitleLanguages',
  audio_title: 'audioTitles',
  subtitle_title: 'subtitleTitles',
  audio_codec: 'audioCodec',
  audio_channels: 'audioChannels',
  media_source_id: 'mediaSourceId',
  library_id: 'libraryId',
  season: 'seasonIndex',
  country: 'countries.name',
  collection: 'collections.name',
  audience_rating: 'audienceRating',
  critic_rating: 'criticRating',
};

export const indexFieldToVirtualField = invert(virtualFieldToIndexField, true);

const indexOperatorToSyntax: Dictionary<string> = {
  contains: '~',
  'not contains': '!~',
  to: 'between',
  'starts with': '<',
};

function normalizeReleaseDate(value: string) {
  for (const format of ['YYYY-MM-DD', 'YYYYMMDD']) {
    const d = dayjs(value, format, true);
    if (d.isValid()) {
      return +d;
    }
  }
  throw new Error(`Could not parse inputted date string: ${value}`);
}

type Converter<In, Out = In> = (input: In) => Out;

const numericFieldNormalizersByField = {
  minutes: (mins: number) => mins * 60 * 1000,
  seconds: (secs: number) => secs * 1000,
} satisfies Record<string, Converter<number>>;

// Inverse converters for round-trip conversion back to original units
const numericFieldDenormalizersByField = {
  minutes: (ms: number) => ms / (60 * 1000),
  seconds: (ms: number) => ms / 1000,
} satisfies Record<string, Converter<number>>;

const dateFieldNormalizersByField = {
  release_date: normalizeReleaseDate,
  added_date: normalizeReleaseDate,
} satisfies Record<string, Converter<string, number>>;

const dateFieldDenormalizersByField = {
  release_date: (ms) => dayjs(ms).format('YYYY-MM-DD'),
} satisfies Record<string, Converter<number, string>>;

const stringOperatorTokens = new Set<TokenType>([
  EqOperator,
  NeqOperator,
  LessThanOrEqualOperator,
  LessThanOperator,
  NotContainsOperator,
  ContainsOperator,
  NotOperator,
  InOperator,
]);

const numericOperatorTokens = new Set<TokenType>([
  EqOperator,
  NeqOperator,
  LessThanOrEqualOperator,
  LessThanOperator,
  GreaterThanOrEqualOperator,
  GreaterThanOperator,
  BetweenOperator,
]);

export class SearchParser extends EmbeddedActionsParser {
  constructor() {
    super(allTokens, { recoveryEnabled: false });
    this.performSelfAnalysis();
  }

  private searchValue = this.RULE('searchValue', () => {
    const valueParts: string[] = [];
    return this.OR([
      {
        // Attempt to consume a quoted string.
        ALT: () => {
          this.CONSUME(OpenQuote, { LABEL: 'str_open' });
          this.AT_LEAST_ONE({
            DEF: () => {
              this.MANY(() => {
                valueParts.push(
                  this.CONSUME2(StringChars, { LABEL: 'query' }).image,
                );
              });
            },
          });
          this.CONSUME3(CloseQuote, { LABEL: 'str_close' });
          return valueParts.join(' ');
        },
      },
      {
        // Attempt to consume an unquoted string. Consumes "integers", "identifiers",
        // and string/numeric field tokens (when not starting a new `field <op>` clause)
        // and joins them with empty string to complete a singular string. This handles
        // things like dates (e.g. 2025-03-02) and unquoted values that match a field name
        // (e.g. `title ~ summary`, `title ~ audience_rating`).
        ALT: () => {
          this.AT_LEAST_ONE2({
            GATE: () => {
              const next = this.LA(1);
              if (next.tokenType === StringField) {
                return !stringOperatorTokens.has(this.LA(2).tokenType);
              }
              if (next.tokenType === NumericField) {
                return !numericOperatorTokens.has(this.LA(2).tokenType);
              }
              return (
                next.tokenType === Identifier || next.tokenType === Integer
              );
            },
            DEF: () => {
              this.OR3([
                {
                  ALT: () =>
                    valueParts.push(
                      this.CONSUME4(Identifier, { LABEL: 'query' }).image,
                    ),
                },
                {
                  ALT: () =>
                    valueParts.push(
                      this.CONSUME4(Integer, { LABEL: 'query' }).image,
                    ),
                },
                {
                  ALT: () =>
                    valueParts.push(
                      this.CONSUME4(StringField, { LABEL: 'query' }).image,
                    ),
                },
                {
                  ALT: () =>
                    valueParts.push(
                      this.CONSUME4(NumericField, { LABEL: 'query' }).image,
                    ),
                },
              ]);
            },
          });

          return valueParts.join('');
        },
      },
    ]);
  });

  private dateValue = this.RULE('dateValue', () => {
    return this.OR([
      {
        GATE: () => {
          const first = this.LA(1);
          const second = this.LA(2);
          return (
            first.tokenType === OpenQuote &&
            second.tokenType === StringChars &&
            /^\d{4}-\d{2}-\d{2}$|^\d{8}$/.test(second.image)
          );
        },
        ALT: () => {
          this.CONSUME(OpenQuote);
          const value = this.CONSUME(StringChars, {
            ERR_MSG:
              'Date fields should be in the format "YYYY-MM-DD" or "YYYYMMDD"',
          }).image;
          this.CONSUME2(CloseQuote);
          return value;
        },
      },
      {
        GATE: () => {
          const first = this.LA(1);
          const second = this.LA(2);
          return (
            first.tokenType === Integer &&
            /^\d{4}$/.test(first.image) &&
            second.tokenType === Identifier &&
            /^-\d{2}-\d{2}$/.test(second.image)
          );
        },
        ALT: () => {
          const year = this.CONSUME(Integer).image;
          const rest = this.CONSUME(Identifier).image;
          return year + rest;
        },
      },
      {
        GATE: () => {
          const first = this.LA(1);
          return first.tokenType === Integer && /^\d{8}$/.test(first.image);
        },
        ALT: () => {
          return this.CONSUME2(Integer).image;
        },
      },
    ]);
  });

  private stringOperator = this.RULE('string_operator', () => {
    return this.OR<{
      op: StringOps;
      value: string | NonEmptyArray<string>;
      negate?: boolean;
    }>([
      {
        ALT: () => {
          const op = this.OR2<StringOps>([
            {
              ALT: () => {
                const tok = this.CONSUME(EqOperator);
                return tok.image === ':' ? '=' : (tok.image as StringOps);
              },
            },
            {
              ALT: () => this.CONSUME(NeqOperator).image as StringOps,
            },
            {
              ALT: () =>
                this.CONSUME(LessThanOrEqualOperator).image as StringOps,
            },
            {
              ALT: () => this.CONSUME(LessThanOperator).image as StringOps,
            },
            {
              ALT: () => {
                this.CONSUME(NotContainsOperator);
                return 'not contains';
              },
            },
            {
              ALT: () => {
                this.CONSUME(ContainsOperator);
                return 'contains';
              },
            },
          ]);

          const value = this.SUBRULE(this.searchValue);
          return {
            op,
            value,
          };
        },
      },
      {
        ALT: () => {
          let negate = false;
          if (this.OPTION(() => this.CONSUME(NotOperator))) {
            negate = true;
          }
          const op = this.CONSUME2(InOperator).image.toLowerCase() as 'in';
          this.CONSUME3(OpenArray);
          const values: string[] = [];
          this.AT_LEAST_ONE_SEP({
            DEF: () => {
              values.push(this.SUBRULE2(this.searchValue));
            },
            SEP: Comma,
          });
          this.CONSUME4(CloseArray);
          // Safe because of "at least one" above
          return { op, value: values as NonEmptyArray<string>, negate };
        },
      },
    ]);
  });

  private numericOperator = this.RULE('numeric_operator', () => {
    return this.OR<StrictOmit<SingleNumericQuery, 'field'>>([
      {
        ALT: () => {
          const op = this.OR2<StrictExclude<NumericOps, 'between'>>([
            {
              ALT: () => {
                const tok = this.CONSUME(EqOperator);
                return tok.image === ':' ? '=' : (tok.image as '=');
              },
            },
            {
              ALT: () => this.CONSUME(NeqOperator).image as '!=',
            },
            {
              ALT: () => this.CONSUME(LessThanOrEqualOperator).image as '<=',
            },
            {
              ALT: () => this.CONSUME(GreaterThanOrEqualOperator).image as '>=',
            },
            {
              ALT: () => this.CONSUME(LessThanOperator).image as '<',
            },
            {
              ALT: () => this.CONSUME(GreaterThanOperator).image as '>',
            },
          ]);

          const value = this.SUBRULE(this.numericValue);
          return {
            op,
            value,
            type: 'single_numeric_query',
          } satisfies StrictOmit<SingleNumericQuery, 'field'>;
        },
      },
      {
        ALT: () => {
          const op = this.CONSUME(
            BetweenOperator,
          ).image.toLowerCase() as 'between';
          let inclLow = false,
            inclHi = false;
          this.OR3([
            {
              ALT: () => this.CONSUME2(OpenParenGroup),
            },
            {
              ALT: () => {
                this.CONSUME2(OpenArray);
                inclLow = true;
              },
            },
          ]);
          const values: number[] = [];
          values.push(this.SUBRULE2(this.numericValue));
          this.OPTION(() => this.CONSUME2(Comma));
          values.push(this.SUBRULE3(this.numericValue));
          this.OR4([
            {
              ALT: () => this.CONSUME3(CloseParenGroup),
            },
            {
              ALT: () => {
                this.CONSUME3(CloseArray);
                inclHi = true;
              },
            },
          ]);
          return {
            op,
            value: values as [number, number],
            includeHigher: inclHi,
            includeLow: inclLow,
            type: 'single_numeric_query',
          } satisfies StrictOmit<SingleNumericQuery, 'field'>;
        },
      },
    ]);
  });

  private numericValue = this.RULE('numeric_value', () =>
    this.OR([
      {
        ALT: () => parseFloat(this.CONSUME(FloatingPoint).image),
      },
      {
        ALT: () => parseInt(this.CONSUME(Integer).image),
      },
    ]),
  );

  private dateOperatorAndValue = this.RULE('date_operator', () => {
    return this.OR<StrictOmit<SingleDateSearchQuery, 'field'>>([
      {
        ALT: () => {
          const op = this.OR2<'inthelast' | 'notinthelast'>([
            {
              ALT: () => {
                this.CONSUME(InTheLastOperator);
                return 'inthelast' as const;
              },
            },
            {
              ALT: () => {
                this.CONSUME(NotInTheLastOperator);
                return 'notinthelast' as const;
              },
            },
          ]);
          const amount = parseInt(this.CONSUME2(Integer).image);
          // 'year' is also a NumericField token, so we must accept both.
          // During Chevrotain's grammar recording phase OR returns undefined,
          // so we guard the toLowerCase call.
          const unitImage = this.OR6<string>([
            {
              ALT: () => this.CONSUME(RelativeDateUnit).image,
            },
            {
              ALT: () => this.CONSUME(NumericField).image,
            },
          ]);
          const unitRaw =
            typeof unitImage === 'string' ? unitImage.toLowerCase() : '';
          const unit = (
            unitRaw.endsWith('s') ? unitRaw.slice(0, -1) : unitRaw
          ) as RelativeDateValue['unit'];
          return {
            type: 'single_date_query',
            op,
            value: { amount, unit },
          } satisfies StrictOmit<SingleDateSearchQuery, 'field'>;
        },
      },
      {
        ALT: () => {
          const op = this.OR3<
            StrictExclude<DateOps, 'between' | 'inthelast' | 'notinthelast'>
          >([
            {
              ALT: () => {
                const tok = this.CONSUME(EqOperator);
                return tok.image === ':' ? '=' : (tok.image as '=');
              },
            },
            {
              ALT: () => this.CONSUME(LessThanOrEqualOperator).image as '<=',
            },
            {
              ALT: () => this.CONSUME(LessThanOperator).image as '<',
            },
            {
              ALT: () => this.CONSUME(GreaterThanOrEqualOperator).image as '>=',
            },
            {
              ALT: () => this.CONSUME(GreaterThanOperator).image as '>',
            },
          ]);

          const value = this.SUBRULE(this.dateValue);
          return {
            type: 'single_date_query',
            op,
            value,
          } satisfies StrictOmit<SingleDateSearchQuery, 'field'>;
        },
      },
      {
        ALT: () => {
          const op = this.CONSUME(
            BetweenOperator,
          ).image.toLowerCase() as 'between';
          let inclLow = false,
            inclHi = false;
          this.OR4([
            {
              ALT: () => this.CONSUME2(OpenParenGroup),
            },
            {
              ALT: () => {
                this.CONSUME2(OpenArray);
                inclLow = true;
              },
            },
          ]);
          const values: string[] = [];
          values.push(this.SUBRULE2(this.dateValue));
          this.OPTION(() => this.CONSUME2(Comma));
          values.push(this.SUBRULE3(this.dateValue));
          this.OR5([
            {
              ALT: () => this.CONSUME3(CloseParenGroup),
            },
            {
              ALT: () => {
                this.CONSUME3(CloseArray);
                inclHi = true;
              },
            },
          ]);
          return {
            op,
            value: values as [string, string],
            includeHigher: inclHi,
            includeLow: inclLow,
            type: 'single_date_query',
          } satisfies StrictOmit<SingleDateSearchQuery, 'field'>;
        },
      },
    ]);
  });

  private singleStringSearch = this.RULE('singleStringSearch', () => {
    const field = this.CONSUME(StringField, { LABEL: 'field' }).image;
    const { op, value, negate } = this.SUBRULE(this.stringOperator, {
      LABEL: 'op',
    });
    return {
      type: 'single_query' as const,
      field,
      op,
      value,
      negate,
    } satisfies SingleStringSearchQuery;
  });

  private singleNumericSearch = this.RULE('singleNumericSearch', () => {
    const field = this.CONSUME(NumericField).image;
    const opRet = this.SUBRULE(this.numericOperator);

    if (opRet.op === 'between') {
      return {
        type: 'single_numeric_query' as const,
        field,
        op: 'between',
        value: opRet.value,
        includeHigher: opRet.includeHigher,
        includeLow: opRet.includeLow,
      } satisfies SingleNumericQuery;
    }

    return {
      type: 'single_numeric_query' as const,
      field,
      op: opRet.op,
      value: opRet.value,
    } satisfies SingleNumericQuery;
  });

  private singleDateSearch = this.RULE('singleDateSearch', () => {
    const field = this.CONSUME(DateField, { LABEL: 'field' }).image;
    const opRet = this.SUBRULE(this.dateOperatorAndValue, { LABEL: 'op' });
    if (opRet.op === 'inthelast' || opRet.op === 'notinthelast') {
      return {
        type: 'single_date_query',
        field,
        op: opRet.op,
        value: opRet.value,
      } satisfies SingleDateSearchQuery;
    }
    if (opRet.op === 'between') {
      return {
        type: 'single_date_query',
        field,
        op: 'between',
        value: opRet.value,
        includeHigher: opRet.includeHigher,
        includeLow: opRet.includeLow,
      } satisfies SingleDateSearchQuery;
    }

    return {
      type: 'single_date_query',
      field,
      op: opRet.op,
      value: opRet.value as string,
    } satisfies SingleDateSearchQuery;
  });

  private parenGroup = this.RULE('parenGroup', () => {
    this.CONSUME(OpenParenGroup);
    const clauses: SearchClause[] = [];
    this.AT_LEAST_ONE(() => {
      clauses.push(this.SUBRULE(this.searchClause));
    });
    this.CONSUME(CloseParenGroup);

    return {
      type: 'search_group' as const,
      clauses,
    } satisfies SearchGroup;
  });

  private singleSearch = this.RULE('singleSearch', () => {
    return this.OR<SingleSearch>([
      {
        ALT: () => this.SUBRULE(this.singleStringSearch),
      },
      {
        ALT: () => this.SUBRULE(this.singleNumericSearch),
      },
      {
        ALT: () => this.SUBRULE(this.singleDateSearch),
      },
    ]);
  });

  private searchClause = this.RULE('searchClause', () => {
    let clause: SearchClause;

    // First, match either a parenGroup or a singleSearch
    this.OR([
      {
        ALT: () => {
          clause = this.SUBRULE(this.parenGroup);
        },
      },
      {
        ALT: () => {
          clause = this.SUBRULE(this.singleSearch);
        },
      },
    ]);

    // Then, optionally check for a binary operator (AND/OR)
    let isCombo = false;
    let rhs: SearchClause;
    let op: 'or' | 'and' = 'and';

    this.OPTION(() => {
      const opToken = this.OR2([
        {
          ALT: () => this.CONSUME(CombineOr),
        },
        {
          ALT: () => this.CONSUME(CombineAnd),
        },
        {
          ALT: () => this.CONSUME(WhiteSpace),
        },
      ]);
      rhs = this.SUBRULE(this.searchClause);
      op = opToken?.tokenType?.name === CombineOr.name ? 'or' : 'and';
      isCombo = true;
    });

    if (isCombo) {
      clause = {
        type: 'binary_clause',
        lhs: clause!,
        op,
        rhs: rhs!,
      } satisfies BinarySearchClause;
    }

    return clause!;
  });

  public searchExpression = this.RULE('searchExpression', () => {
    const clauses: SearchClause[] = [];
    this.AT_LEAST_ONE(() => {
      clauses.push(this.SUBRULE(this.searchClause));
    });
    return clauses.reduce((prev, value) => {
      return {
        lhs: prev,
        op: 'and',
        rhs: value,
        type: 'binary_clause',
      } satisfies BinarySearchClause;
    });
  });
}

export function tokenizeSearchQuery(queryString: string) {
  return SearchExpressionLexer.tokenize(queryString);
}

// Helper to flatten chains of same-operator binary clauses
// e.g., binary_clause(A, and, binary_clause(B, and, C)) -> [A, B, C]
function collectBinaryClauseChildren(
  clause: SearchClause,
  op: 'and' | 'or',
): SearchClause[] {
  if (clause.type === 'binary_clause' && clause.op === op) {
    return [
      ...collectBinaryClauseChildren(clause.lhs, op),
      ...collectBinaryClauseChildren(clause.rhs, op),
    ];
  }
  return [clause];
}

// Parse a valid SearchClause into an actual Tunarr SearchFilter
export function parsedSearchToRequest(
  input: SearchClause,
  normalizeValues: boolean = true,
): SearchFilter {
  switch (input.type) {
    case 'search_group': {
      if (input.clauses.length === 1) {
        const innerClause = input.clauses[0];
        // If the inner clause is a binary clause, flatten it and mark as grouped
        if (innerClause.type === 'binary_clause') {
          const flatChildren = collectBinaryClauseChildren(
            innerClause,
            innerClause.op,
          );
          return {
            op: innerClause.op,
            type: 'op',
            grouped: true,
            children: flatChildren.map((child) =>
              parsedSearchToRequest(child, normalizeValues),
            ),
          } satisfies SearchFilterOperatorNode;
        }
        // Single non-binary clause doesn't need grouping
        return parsedSearchToRequest(innerClause);
      }

      return {
        op: 'and',
        type: 'op',
        grouped: true,
        children: input.clauses.map((child) =>
          parsedSearchToRequest(child, normalizeValues),
        ),
      } satisfies SearchFilterOperatorNode;
    }
    case 'single_numeric_query': {
      const key: string = virtualFieldToIndexField[input.field] ?? input.field;
      // Store original field name for round-trip conversion
      const originalField = input.field;
      const valueConverter: Converter<number> =
        input.field in numericFieldNormalizersByField
          ? numericFieldNormalizersByField[
              input.field as keyof typeof numericFieldNormalizersByField
            ]
          : identity;

      // Anything other than full inclusive needs to be translated
      // to a binary query.
      if (input.op === 'between') {
        return match([input.includeLow, input.includeHigher])
          .returnType<SearchFilter>()
          .with(
            [true, true],
            () =>
              ({
                type: 'value',
                fieldSpec: {
                  key,
                  name: originalField,
                  op: NumericOpToApiType[input.op],
                  type: 'numeric' as const,
                  value: [
                    valueConverter(input.value[0]),
                    valueConverter(input.value[1]),
                  ],
                },
              }) satisfies SearchFilterValueNode,
          )
          .otherwise(([inclLow, inclHi]) => {
            const lhs = {
              type: 'value',
              fieldSpec: {
                key,
                name: originalField,
                op: inclLow ? '>=' : '>',
                type: 'numeric',
                value: valueConverter(input.value[0]),
              },
            } satisfies SearchFilterValueNode;

            const rhs = {
              type: 'value',
              fieldSpec: {
                key,
                name: originalField,
                op: inclHi ? '<=' : '<',
                type: 'numeric',
                value: valueConverter(input.value[1]),
              },
            } satisfies SearchFilterValueNode;

            return {
              type: 'op',
              op: 'and',
              children: [lhs, rhs],
            };
          });
      }

      return {
        type: 'value',
        fieldSpec: {
          key,
          name: originalField,
          op: NumericOpToApiType[input.op],
          type: 'numeric' as const,
          value: valueConverter(input.value),
        },
      } satisfies SearchFilterValueNode;
    }
    case 'single_date_query': {
      const originalField = input.field;
      const key: string = virtualFieldToIndexField[input.field] ?? input.field;
      const converter =
        input.field in dateFieldNormalizersByField
          ? dateFieldNormalizersByField[
              input.field as keyof typeof dateFieldNormalizersByField
            ]
          : (input: string) => parseInt(input);

      if (input.op === 'inthelast' || input.op === 'notinthelast') {
        const resolved = +dayjs().subtract(
          input.value.amount,
          input.value.unit,
        );
        return {
          type: 'value',
          fieldSpec: {
            key,
            name: originalField,
            op: input.op === 'inthelast' ? '>=' : '<',
            type: 'date' as const,
            value: resolved,
            relativeDate: {
              op: input.op,
              amount: input.value.amount,
              unit: input.value.unit,
            },
          },
        } satisfies SearchFilterValueNode;
      }

      if (input.op === 'between') {
        return {
          type: 'value',
          fieldSpec: {
            key,
            name: originalField,
            op: NumericOpToApiType[input.op],
            type: 'date' as const,
            value: [converter(input.value[0]), converter(input.value[1])],
            relativeDate: undefined,
          },
        } satisfies SearchFilterValueNode;
      } else {
        // After inthelast/notinthelast and between are handled above,
        // value is always a string for comparison operators
        const value = input.value as string;
        return {
          type: 'value',
          fieldSpec: {
            key,
            name: originalField,
            op: NumericOpToApiType[input.op],
            type: 'date' as const,
            value: converter(value),
            relativeDate: undefined,
          },
        } satisfies SearchFilterValueNode;
      }
    }
    case 'single_query': {
      const key: string = virtualFieldToIndexField[input.field] ?? input.field;

      const op = match(input)
        .returnType<StringOperators>()
        .with({ op: 'in', negate: true }, () => 'not in')
        .otherwise(() => StringOpToApiType[input.op]);

      return {
        type: 'value',
        fieldSpec: {
          key,
          name: input.field,
          op,
          type: inConstArr(FactedStringFields, input.field)
            ? 'faceted_string'
            : ('string' as const),
          value: isArray(input.value) ? input.value : [input.value],
        },
      } satisfies SearchFilterValueNode;
    }
    case 'binary_clause': {
      // Flatten chains of same-operator binary clauses
      const flatChildren = collectBinaryClauseChildren(input, input.op);
      return {
        op: input.op.toLowerCase() as Lowercase<SearchFilterOperatorNode['op']>,
        type: 'op',
        children: flatChildren.map((child) =>
          parsedSearchToRequest(child, normalizeValues),
        ),
      } satisfies SearchFilterOperatorNode;
    }
  }
}

// Applies denormalizers to relevant fields. Useful for UI
export function denormalizeSearchFilter(input: SearchFilter): SearchFilter {
  return match(input)
    .returnType<SearchFilter>()
    .with({ type: 'op', children: [P.select()] }, (child) =>
      denormalizeSearchFilter(child),
    )
    .with({ type: 'op' }, (op) => ({
      ...op,
      children: op.children.map(denormalizeSearchFilter),
    }))
    .with(
      {
        type: 'value',
        fieldSpec: { type: 'numeric', name: P.when(isNonEmptyString) },
      },
      (numeric) => {
        const denorm = has(
          numericFieldDenormalizersByField,
          numeric.fieldSpec.name,
        )
          ? (numericFieldDenormalizersByField[
              numeric.fieldSpec.name
            ] as Converter<number>)
          : identity<number>;
        if (isArray(numeric.fieldSpec.value)) {
          return {
            type: 'value',
            fieldSpec: {
              ...numeric.fieldSpec,
              value: numeric.fieldSpec.value.map(denorm) as [number, number],
            },
          };
        } else {
          return {
            type: 'value',
            fieldSpec: {
              ...numeric.fieldSpec,
              value: denorm(numeric.fieldSpec.value),
            },
          };
        }
      },
    )
    .with({ type: 'value' }, (field) => field)
    .exhaustive();
}

/**
 * Takes a search filter which may have virtual fields and / or need value
 * conversions and normalizes it to prepare it for search against the Tunarr
 * API
 */
export function normalizeSearchFilter(input: SearchFilter): SearchFilter {
  return match(input)
    .returnType<SearchFilter>()
    .with({ type: 'op', children: [P.select()] }, (child) =>
      normalizeSearchFilter(child),
    )
    .with({ type: 'op' }, (op) => ({
      ...op,
      children: op.children.map(normalizeSearchFilter),
    }))
    .with({ type: 'value', fieldSpec: { type: 'numeric' } }, (numeric) => {
      const aliasOrKey = numeric.fieldSpec.name ?? numeric.fieldSpec.key;
      const key: string =
        (isNonEmptyString(numeric.fieldSpec.name)
          ? virtualFieldToIndexField[numeric.fieldSpec.name]
          : null) ?? numeric.fieldSpec.key;

      const valueConverter: Converter<number> = has(
        numericFieldNormalizersByField,
        aliasOrKey,
      )
        ? (numericFieldNormalizersByField[aliasOrKey] as Converter<number>)
        : identity;

      if (isArray(numeric.fieldSpec.value)) {
        return {
          type: 'value',
          fieldSpec: {
            ...numeric.fieldSpec,
            key,
            value: [
              valueConverter(numeric.fieldSpec.value[0]),
              valueConverter(numeric.fieldSpec.value[1]),
            ],
          },
        };
      } else {
        return {
          type: 'value',
          fieldSpec: {
            ...numeric.fieldSpec,
            key,
            value: valueConverter(numeric.fieldSpec.value),
          },
        };
      }
    })
    .with({ type: 'value', fieldSpec: { type: 'date' } }, ({ fieldSpec }) => {
      const key: string =
        virtualFieldToIndexField[fieldSpec.key] ?? fieldSpec.key;
      const converter = identity;
      if (isArray(fieldSpec.value)) {
        return {
          type: 'value',
          fieldSpec: {
            ...fieldSpec,
            key,
            value: [
              converter(fieldSpec.value[0]),
              converter(fieldSpec.value[1]),
            ],
          },
        };
      } else {
        return {
          type: 'value',
          fieldSpec: {
            ...fieldSpec,
            key,
            value: converter(fieldSpec.value),
          },
        };
      }
    })
    .with(
      {
        type: 'value',
        fieldSpec: { type: P.union('faceted_string', 'string') },
      },
      ({ fieldSpec }) => {
        const key: string =
          virtualFieldToIndexField[fieldSpec.key] ?? fieldSpec.key;
        return {
          type: 'value',
          fieldSpec: {
            ...fieldSpec,
            key,
            type: 'string' as const,
          },
        };
      },
    )
    .exhaustive();
}

interface Stringable {
  toString(): string;
}

function findDenormalizer(
  fieldSpec: SearchField,
): Converter<number, Stringable> {
  return match(fieldSpec)
    .with(
      { type: 'numeric', name: P.when(isNonEmptyString) },
      (spec) => has(numericFieldDenormalizersByField, spec.name),
      (spec) =>
        numericFieldDenormalizersByField[spec.name] as Converter<number>,
    )
    .with(
      { type: 'date', name: P.when(isNonEmptyString) },
      (spec) => has(dateFieldDenormalizersByField, spec.name),
      (spec) =>
        dateFieldDenormalizersByField[spec.name] as Converter<number, string>,
    )
    .otherwise(() => identity);
}

export function searchFilterToString(input: SearchFilter): string {
  switch (input.type) {
    case 'op': {
      const children = input.children.map((child) =>
        searchFilterToString(child),
      );
      if (children.length === 0) {
        return '';
      }
      if (children.length === 1) {
        return children[0];
      }
      const joined = children.join(` ${input.op.toUpperCase()} `);
      // Only wrap in parentheses if this was an explicit group in the original query
      return input.grouped ? `(${joined})` : joined;
    }
    case 'value': {
      // Use the original field name if stored, otherwise fall back to index field mapping
      const key =
        emptyStringToNull(input.fieldSpec.name) ??
        head(indexFieldToVirtualField[input.fieldSpec.key]) ??
        input.fieldSpec.key;

      // Relative date expressions round-trip as their original syntax
      if (input.fieldSpec.type === 'date' && input.fieldSpec.relativeDate) {
        const rd = input.fieldSpec.relativeDate;
        const unitStr = rd.amount === 1 ? rd.unit : rd.unit + 's';
        return `${key} ${rd.op} ${rd.amount} ${unitStr}`;
      }

      const op =
        indexOperatorToSyntax[input.fieldSpec.op] ?? input.fieldSpec.op;

      // Get denormalizer for numeric fields (e.g., convert ms back to minutes)
      const denormalizer = findDenormalizer(input.fieldSpec);

      let valueString: string;
      if (isNumber(input.fieldSpec.value)) {
        valueString = denormalizer(input.fieldSpec.value).toString();
      } else if (input.fieldSpec.value.length === 0) {
        return '';
      } else if (
        input.fieldSpec.value.length === 1 &&
        input.fieldSpec.op !== 'in' &&
        input.fieldSpec.op !== 'not in'
      ) {
        const value = input.fieldSpec.value[0];
        const repr = `"${value}"`;
        return `${key} ${op} ${repr}`;
      } else {
        const components: string[] = [];
        for (const x of input.fieldSpec.value) {
          if (isNumber(x)) {
            components.push(denormalizer(x).toString());
          } else {
            components.push(`"${x}"`);
          }
        }
        valueString = `[${components.join(', ')}]`;
      }

      return `${key} ${op} ${valueString}`;
    }
  }
}

const PRETTY_INDENT = '  ';

// Multi-line form of searchFilterToString for display. It adds parentheses
// in the same places, so both forms parse to the same filter.
export function searchFilterToPrettyString(
  input: SearchFilter,
  indent: string = '',
): string {
  switch (input.type) {
    case 'op': {
      if (input.children.length === 0) {
        return '';
      }
      if (input.children.length === 1) {
        return searchFilterToPrettyString(input.children[0], indent);
      }
      const op = input.op.toUpperCase();
      if (input.grouped) {
        const inner = indent + PRETTY_INDENT;
        const body = input.children
          .map((child) => searchFilterToPrettyString(child, inner))
          .join(`\n${inner}${op} `);
        return `(\n${inner}${body}\n${indent})`;
      }
      return input.children
        .map((child) => searchFilterToPrettyString(child, indent))
        .join(`\n${indent}${op} `);
    }
    case 'value':
      return searchFilterToString(input);
  }
}

export function searchItemTypeFromContentType(
  mediaType: MediaSourceContentType,
): ProgramLike['type'] {
  switch (mediaType) {
    case 'movies':
      return 'movie';
    case 'shows':
      return 'show';
    case 'tracks':
      return 'artist';
    case 'other_videos':
      return 'other_video';
    case 'music_videos':
      return 'music_video';
  }
}

export function makeSearchTypeFilter(
  mediaType: MediaSourceContentType,
): SearchFilter {
  return {
    type: 'value',
    fieldSpec: {
      key: 'type',
      name: 'type',
      op: '=',
      type: 'string',
      value: [searchItemTypeFromContentType(mediaType)],
    },
  };
}

export function makeMediaSourceIdFilter(
  mediaSourceId: MediaSourceId,
): SearchFilterValueNode {
  return {
    type: 'value',
    fieldSpec: {
      key: 'mediaSourceId',
      name: 'media_source_id',
      op: '=',
      type: 'string',
      value: [mediaSourceId],
    },
  };
}

export function makeLibraryIdFilter(libraryId: string): SearchFilterValueNode {
  return {
    type: 'value',
    fieldSpec: {
      key: 'libraryId',
      name: 'library_id',
      op: '=',
      type: 'string',
      value: [libraryId],
    },
  };
}

// The query syntax has no escapes, so a quoted value cannot hold `"`, `\` or `{`.
// Those characters and `}` become spaces so the filter always serializes to a
// valid query and the words around them stay apart.
export function makeTitleContainsFilter(term: string): SearchFilterValueNode & {
  fieldSpec: StringSearchField;
} {
  return {
    type: 'value',
    fieldSpec: {
      key: 'title',
      name: 'title',
      op: 'contains',
      type: 'string',
      value: [
        term
          .replace(/["\\{}]/g, ' ')
          .replace(/\s+/g, ' ')
          .trim(),
      ],
    },
  };
}
