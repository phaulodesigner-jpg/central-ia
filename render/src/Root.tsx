import React from 'react';
import { Composition } from 'remotion';
import { Motion } from './Motion';
import { calcularTempos, FPS } from './tempo';
import { exemplo, MotionProps } from './tipos';
import './fontes';

export const Root: React.FC = () => (
  <Composition
    id="Motion"
    component={Motion}
    width={1080}
    height={1920}
    fps={FPS}
    durationInFrames={FPS * 20}
    defaultProps={exemplo}
    calculateMetadata={({ props }) => ({
      durationInFrames: Math.ceil(calcularTempos(props as MotionProps).total * FPS),
    })}
  />
);
