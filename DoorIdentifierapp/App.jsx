const subscribeToClassification = (filename) => {
        if (!db) return;
        setIsLoading(true);
        setLoadingMessage("Gateway Agent Pipeline running...");
        
        // 1. Set up the query targeting the specific document tied to this upload session
        const q = query(collection(db, "door_classifications"), where("filename", "==", filename));
        
        // 2. Listen for the Cloud Function to write the final Vertex AI JSON to the document
        const unsubscribe = onSnapshot(q, (snapshot) => {
            snapshot.docChanges().forEach((change) => {
                if (change.type === "added" || change.type === "modified") {
                    const data = change.doc.data();
                    setIsLoading(false);
                    
                    // Handle Gateway Rejections (e.g., blurry images)
                    if (data.status === "ERROR") {
                        setError(data.reason || "Quality check failed. Please try again.");
                        setAllSortedMatches([]);
                    } else {
                        // Safely handle potentially null values from the Vertex AI JSON
                        const folder = data.matchedFolder || "";
                        const matchedDoor = sampleDoors.find(d => d.storageFolder === folder);
                        const matchKey = matchedDoor ? `${matchedDoor.name}-${matchedDoor.texture}` : (folder || "unknown");
                        
                        // Map the AI data to the front-end match state
                        const match = {
                            id: matchKey,
                            name: matchedDoor ? matchedDoor.name : (data.species && data.stain ? `${data.species}, ${data.stain}` : "Unknown Door"),
                            texture: matchedDoor ? matchedDoor.texture : (folder ? folder.toUpperCase().substring(0, 4) : "UNKN"),
                            src: matchedDoor?.images[0]?.src || 'https://placehold.co/400x500/e2e8f0/475569?text=Sample',
                            score: data.confidenceScore ? 1.0 - data.confidenceScore : 0,
                            confidence: data.confidenceScore ? Math.round(data.confidenceScore * 100) : 0
                        };
                        
                        setAllSortedMatches([match]);
                        handleMatch(matchKey);
                    }
                    
                    // Stop listening once the result is safely received
                    unsubscribe(); 
                }
            });
        }, (err) => {
            setError(`Listener error: ${err.message}`);
            setIsLoading(false);
        });
    };