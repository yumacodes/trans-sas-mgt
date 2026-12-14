/// <reference types="expo/types" />

declare module '*.png' {
  import type { ImageSourcePropType } from 'react-native';
  const source: ImageSourcePropType & number;
  export default source;
}
