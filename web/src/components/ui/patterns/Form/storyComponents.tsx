import { Box } from '@mui/material';
import type { ReactNode } from 'react';

// Story-only components. Nothing in the app imports this file.

// A page-sized frame. Its transform makes the SaveBar's fixed position
// relative to the frame instead of the canvas.
export const StoryFrame = ({
  phone = false,
  height,
  children,
}: {
  phone?: boolean;
  height?: number;
  children: ReactNode;
}) => (
  <Box
    sx={{
      width: phone ? 390 : '100%',
      height: height ?? (phone ? 844 : 640),
      mx: 'auto',
      overflowY: 'auto',
      transform: 'translateZ(0)',
      border: 1,
      borderColor: 'divider',
      bgcolor: 'background.default',
      p: phone ? 2 : 4,
    }}
  >
    {children}
  </Box>
);
