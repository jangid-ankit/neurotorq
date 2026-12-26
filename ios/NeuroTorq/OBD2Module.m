#import <React/RCTBridgeModule.h>
#import <React/RCTEventEmitter.h>

@interface RCT_EXTERN_MODULE(OBD2Module, RCTEventEmitter)
RCT_EXTERN_METHOD(refresh)
RCT_EXTERN_METHOD(startScan:(nonnull NSNumber *)durationSeconds)
RCT_EXTERN_METHOD(stopScan)
RCT_EXTERN_METHOD(connect:(NSString *)deviceId
                  name:(nullable NSString *)name
                  endpoints:(nullable NSDictionary *)endpoints)
RCT_EXTERN_METHOD(disconnect)
RCT_EXTERN_METHOD(setPidMode:(nonnull NSNumber *)pid mode:(NSString *)mode)
RCT_EXTERN_METHOD(startRide:(nullable NSString *)fuelModel
                  milOn:(nullable NSNumber *)milOn
                  dtcCount:(nullable NSNumber *)dtcCount
                  milDistanceKm:(nullable NSNumber *)milDistanceKm)
RCT_EXTERN_METHOD(stopRide)
RCT_EXTERN_METHOD(setFuelModel:(NSString *)fuelModel)
RCT_EXTERN_METHOD(setAppContext:(NSString *)appState screenAwake:(BOOL)screenAwake)
@end
