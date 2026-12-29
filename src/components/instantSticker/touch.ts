// A 44px target on every touch screen. The max-sm rule in the shared button
// only covers phones; an iPad held either way is wider than 640px and still
// driven by a finger.
export const TOUCH_TARGET = "[@media(pointer:coarse)]:min-h-[44px] [@media(pointer:coarse)]:min-w-[44px]";
