import { describe, expect, test } from "bun:test";
import { addressFromBooking, vehicleFromBooking } from "../src/lib/guest-profile";

describe("vehicleFromBooking", () => {
  test("reads the vehicle stored on the booking", () => {
    expect(
      vehicleFromBooking({ id: "b1", vehicle_year: 2019, vehicle_make: "Toyota", vehicle_model: "Camry" })
    ).toEqual({ year: 2019, make: "Toyota", model: "Camry" });
  });

  test("accepts the year as a numeric string", () => {
    expect(
      vehicleFromBooking({ id: "b1", vehicle_year: "2021", vehicle_make: "Ford", vehicle_model: "F-150" })
    ).toEqual({ year: 2021, make: "Ford", model: "F-150" });
  });

  test("returns null when no vehicle was captured", () => {
    expect(vehicleFromBooking({ id: "b1", vehicle_make: " ", vehicle_model: null })).toBeNull();
  });

  test("drops an implausible year rather than saving it", () => {
    expect(
      vehicleFromBooking({ id: "b1", vehicle_year: 0, vehicle_make: "Honda", vehicle_model: "Civic" })
    ).toEqual({ year: null, make: "Honda", model: "Civic" });
  });
});

describe("addressFromBooking", () => {
  test("parses street, city, state and zip", () => {
    expect(
      addressFromBooking({ id: "b1", service_address: "123 Main St, Denver, CO 80202" })
    ).toEqual({ street: "123 Main St", city: "Denver", state: "CO", zip_code: "80202", label: "Service address" });
  });

  test("keeps a multi-part city together", () => {
    expect(
      addressFromBooking({ id: "b1", service_address: "9 Elm Ave, Apt 4, Colorado Springs, CO 80903-1234" })
    ).toEqual({
      street: "9 Elm Ave",
      city: "Apt 4, Colorado Springs",
      state: "CO",
      zip_code: "80903-1234",
      label: "Service address",
    });
  });

  test("saves a partial address instead of discarding it", () => {
    expect(addressFromBooking({ id: "b1", service_address: "555 Pearl St, Boulder" })).toEqual({
      street: "555 Pearl St",
      city: "Boulder",
      state: "",
      zip_code: "",
      label: "Service address",
    });
  });

  test("returns null when there is nothing usable", () => {
    expect(addressFromBooking({ id: "b1", service_address: "Denver" })).toBeNull();
    expect(addressFromBooking({ id: "b1", service_address: null })).toBeNull();
  });
});
