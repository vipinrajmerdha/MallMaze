(function () {
  "use strict";

  if (window.MM_MAPS) return;

  const DEFAULT_CENTER = { lat: 17.385, lng: 78.4867 };
  let configPromise = null;
  let mapsPromise = null;

  async function getConfig() {
    if (!configPromise) {
      configPromise = window.MM_API?.mapsConfig?.()
        .catch(() => ({ maps_configured: false, maps_js_api_key: "" }))
        || Promise.resolve({ maps_configured: false, maps_js_api_key: "" });
    }
    return configPromise;
  }

  async function loadMaps() {
    if (window.google?.maps?.Map) return window.google.maps;
    if (!mapsPromise) {
      mapsPromise = (async () => {
        const config = await getConfig();
        const key = String(config?.maps_js_api_key || "").trim();
        if (!key) throw new Error("Google Maps is not configured yet. Nearby store distances still work; map view needs a Maps browser key.");

        await new Promise((resolve, reject) => {
          const callbackName = `__mmMapsReady_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
          const script = document.createElement("script");
          const timeout = setTimeout(() => finish(new Error("Google Maps took too long to load.")), 15000);
          const finish = (error) => {
            clearTimeout(timeout);
            delete window[callbackName];
            if (error) reject(error);
            else resolve();
          };
          window[callbackName] = () => finish();
          script.async = true;
          script.defer = true;
          script.onerror = () => finish(new Error("Google Maps could not load. Check the browser key and its website restrictions."));
          script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}&v=weekly&loading=async&callback=${callbackName}`;
          document.head.appendChild(script);
        });
        if (!window.google?.maps?.Map) throw new Error("Google Maps loaded without its map library.");
        return window.google.maps;
      })().catch((error) => {
        mapsPromise = null;
        throw error;
      });
    }
    return mapsPromise;
  }

  function coordinatesOf(store) {
    const location = store?.location && typeof store.location === "object" ? store.location : {};
    const rawLat = store?.latitude ?? location.lat ?? location.latitude;
    const rawLng = store?.longitude ?? location.lng ?? location.longitude;
    if (rawLat == null || rawLng == null || String(rawLat).trim() === "" || String(rawLng).trim() === "") return null;
    const lat = Number(rawLat);
    const lng = Number(rawLng);
    return Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180
      ? { lat, lng }
      : null;
  }

  function status(container, message) {
    if (!container) return;
    container.innerHTML = "";
    const note = document.createElement("p");
    note.className = "mm-map-status";
    note.setAttribute("role", "status");
    note.textContent = message;
    container.appendChild(note);
  }

  async function mountNearbyStores(container, stores, options = {}) {
    if (!container) return null;
    try {
      const maps = await loadMaps();
      if (!container.isConnected) return null;
      const center = options.location && Number.isFinite(Number(options.location.latitude)) && Number.isFinite(Number(options.location.longitude))
        ? { lat: Number(options.location.latitude), lng: Number(options.location.longitude) }
        : DEFAULT_CENTER;
      const map = new maps.Map(container, {
        center,
        zoom: options.location ? 13 : 11,
        mapTypeControl: false,
        streetViewControl: false,
        fullscreenControl: true,
        clickableIcons: false
      });
      const info = new maps.InfoWindow();
      let storeMarkers = [];
      let userMarker = null;
      const setStores = (nextStores) => {
        storeMarkers.forEach((marker) => marker.setMap(null));
        storeMarkers = [];
        (nextStores || []).forEach((store) => {
          const position = coordinatesOf(store);
          if (!position) return;
          const marker = new maps.Marker({ map, position, title: String(store.name || "MallMaze store") });
          marker.addListener("click", () => {
            const content = document.createElement("div");
            content.className = "mm-map-info";
            const name = document.createElement("strong");
            name.textContent = String(store.name || "Local store");
            content.appendChild(name);
            const detail = document.createElement("span");
            detail.textContent = [store.category, store.city].filter(Boolean).join(" · ");
            content.appendChild(detail);
            if (typeof options.onStoreSelect === "function") {
              const link = document.createElement("button");
              link.type = "button";
              link.textContent = "Open store";
              link.addEventListener("click", () => options.onStoreSelect(store));
              content.appendChild(link);
            }
            info.setContent(content);
            info.open({ map, anchor: marker });
          });
          storeMarkers.push(marker);
        });
        if (!userMarker && storeMarkers.length === 1) {
          map.setCenter(storeMarkers[0].getPosition());
          map.setZoom(14);
        } else if (!userMarker && storeMarkers.length > 1) {
          const bounds = new maps.LatLngBounds();
          storeMarkers.forEach((marker) => bounds.extend(marker.getPosition()));
          map.fitBounds(bounds, 36);
        } else if (!storeMarkers.length && !userMarker) {
          map.setCenter(center);
        }
      };
      const setLocation = (location) => {
        if (!location) {
          if (userMarker) userMarker.setMap(null);
          userMarker = null;
          return;
        }
        const position = { lat: Number(location.latitude), lng: Number(location.longitude) };
        if (!Number.isFinite(position.lat) || !Number.isFinite(position.lng)) return;
        if (userMarker) userMarker.setMap(null);
        userMarker = new maps.Marker({ map, position, title: "Your selected location", label: "You" });
        map.setCenter(position);
        map.setZoom(Math.max(map.getZoom() || 12, 13));
      };
      setStores(stores);
      if (options.location) setLocation(options.location);
      return { map, setStores, setLocation };
    } catch (error) {
      status(container, error.message || "Google Maps is unavailable right now.");
      return null;
    }
  }

  async function mountLocationPicker(container, options = {}) {
    if (!container) return null;
    try {
      const maps = await loadMaps();
      if (!container.isConnected) return null;
      const position = options.latitude != null && options.longitude != null
        ? { lat: Number(options.latitude), lng: Number(options.longitude) }
        : DEFAULT_CENTER;
      const map = new maps.Map(container, {
        center: position,
        zoom: options.latitude != null && options.longitude != null ? 16 : 12,
        mapTypeControl: false,
        streetViewControl: false,
        fullscreenControl: false,
        clickableIcons: false
      });
      const marker = new maps.Marker({ map, position, draggable: true, title: "Store location" });
      const select = (nextPosition) => {
        const value = { latitude: Number(nextPosition.lat()), longitude: Number(nextPosition.lng()) };
        marker.setPosition(nextPosition);
        if (typeof options.onPick === "function") options.onPick(value);
      };
      map.addListener("click", (event) => select(event.latLng));
      marker.addListener("dragend", (event) => select(event.latLng));
      return {
        map,
        setLocation(latitude, longitude) {
          const next = { lat: Number(latitude), lng: Number(longitude) };
          if (!Number.isFinite(next.lat) || !Number.isFinite(next.lng)) return;
          marker.setPosition(next);
          map.setCenter(next);
          map.setZoom(16);
          if (typeof options.onPick === "function") options.onPick({ latitude: next.lat, longitude: next.lng });
        }
      };
    } catch (error) {
      status(container, error.message || "Google Maps is unavailable right now.");
      return null;
    }
  }

  async function reverseGeocode(latitude, longitude) {
    const lat = Number(latitude);
    const lng = Number(longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      throw new Error("Invalid coordinates.");
    }
    const maps = await loadMaps();
    if (!maps.Geocoder) {
      throw new Error("Google Maps Geocoder is not available.");
    }
    const geocoder = new maps.Geocoder();
    const response = await geocoder.geocode({ location: { lat, lng } });
    const results = Array.isArray(response?.results) ? response.results : [];
    const primary = results[0];
    if (!primary) {
      throw new Error("No address found for this location.");
    }
    const components = Array.isArray(primary.address_components) ? primary.address_components : [];
    const pick = (type) => components.find((c) => Array.isArray(c.types) && c.types.includes(type))?.long_name || "";
    const establishment = results.find((r) => Array.isArray(r.types) && (r.types.includes("establishment") || r.types.includes("point_of_interest") || r.types.includes("store")));
    const placeName = establishment?.address_components?.[0]?.long_name || "";
    const linkedPlace = establishment || primary;
    return {
      formatted_address: String(primary.formatted_address || "").trim(),
      city: pick("locality") || pick("administrative_area_level_2") || "",
      state: pick("administrative_area_level_1") || "",
      postal_code: pick("postal_code") || "",
      place_id: String(linkedPlace.place_id || primary.place_id || ""),
      place_name: String(placeName || "").trim()
    };
  }

  window.MM_MAPS = { load: loadMaps, mountNearbyStores, mountLocationPicker, coordinatesOf, reverseGeocode };
})();
