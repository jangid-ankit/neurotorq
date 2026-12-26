#import <React/RCTBridgeModule.h>

@interface RCT_EXTERN_MODULE(OrientationModule, NSObject)
RCT_EXTERN_METHOD(lockLandscape)
RCT_EXTERN_METHOD(unlockAndPortrait)
@end
