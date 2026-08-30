import { WebSocketServer } from "ws";

const wss = new WebSocketServer({ port: 8080 });

let allSockets = [];

// ─── Rate Limiting Store ──────────────────────────────────────────────────────
const userMessageLog = {};
const RATE_LIMIT_MAX = 10;
const RATE_LIMIT_WINDOW = 5000;

function generateRoomID() {
    return Math.random().toString(36).substring(2, 8).toUpperCase();
}

// ─── Helper: Check Rate Limit ─────────────────────────────────────────────────
function isRateLimited(username) {
    const now = Date.now();

    if (!userMessageLog[username]) {
        userMessageLog[username] = [];
    }

    userMessageLog[username] = userMessageLog[username].filter(
        (t) => now - t < RATE_LIMIT_WINDOW
    );

    if (userMessageLog[username].length >= RATE_LIMIT_MAX) {
        return true;
    }

    userMessageLog[username].push(now);
    return false;
}

// ─── Helper: Clean up rate limit data ─────────────────────────────────────────
function cleanupUserData(username) {
    delete userMessageLog[username];
}

// ─── WebSocket Connection ─────────────────────────────────────────────────────
wss.on("connection", function (socket) {

    socket.isAlive = true;

    socket.on("pong", () => {
        socket.isAlive = true;
    });

    socket.on("message", (messages) => {
        let parsedMsg;

        try {
            parsedMsg = JSON.parse(messages.toString());
        } catch (err) {
            socket.send(JSON.stringify({
                type: "error",
                payload: { message: "Invalid message format" }
            }));
            return;
        }

        if (!parsedMsg.type) {
            socket.send(JSON.stringify({
                type: "error",
                payload: { message: "Message type is required" }
            }));
            return;
        }

        // ─── Generate Room ────────────────────────────────────────────────
        if (parsedMsg.type === "generate-room") {
            const newRoom = generateRoomID();

            socket.send(JSON.stringify({
                type: "room-generated",
                payload: { roomId: newRoom }
            }));
        }

        // ─── Join Room ────────────────────────────────────────────────────
        if (parsedMsg.type === "join") {
            const { roomId, username } = parsedMsg.payload || {};

            if (!roomId || !roomId.trim()) {
                socket.send(JSON.stringify({
                    type: "error",
                    payload: { message: "Room ID is required" }
                }));
                return;
            }

            if (!username || !username.trim()) {
                socket.send(JSON.stringify({
                    type: "error",
                    payload: { message: "Username is required" }
                }));
                return;
            }

            if (username.trim().length > 20) {
                socket.send(JSON.stringify({
                    type: "error",
                    payload: { message: "Username must be 20 characters or less" }
                }));
                return;
            }

            const existingUser = allSockets.find((x) => x.socket === socket);
            if (existingUser) {
                allSockets = allSockets.filter((x) => x.socket !== socket);
            }

            const cleanUsername = username.trim();
            allSockets.push({
                socket,
                room: roomId.trim(),
                username: cleanUsername
            });

            socket.send(JSON.stringify({
                type: "joined",
                payload: {
                    roomId: roomId.trim(),
                    message: `You joined room ${roomId.trim()}`
                }
            }));

            // Notify others in room
            allSockets.forEach((user) => {
                if (user.room === roomId.trim() && user.socket !== socket) {
                    user.socket.send(JSON.stringify({
                        type: "user-joined",
                        payload: {
                            message: `${cleanUsername} joined the room`,
                            timestamp: new Date().toISOString()
                        }
                    }));
                }
            });
        }

        // ─── Chat Message ─────────────────────────────────────────────────
        if (parsedMsg.type === "chat") {
            const currUser = allSockets.find((x) => x.socket === socket);
            if (!currUser) return;

            const messageText = parsedMsg.payload?.message?.trim();

            if (!messageText) {
                socket.send(JSON.stringify({
                    type: "error",
                    payload: { message: "Message cannot be empty" }
                }));
                return;
            }

            if (messageText.length > 1000) {
                socket.send(JSON.stringify({
                    type: "error",
                    payload: { message: "Message must be under 1000 characters" }
                }));
                return;
            }

            if (isRateLimited(currUser.username)) {
                socket.send(JSON.stringify({
                    type: "error",
                    payload: { message: "You are sending messages too fast. Please slow down." }
                }));
                return;
            }

            const timestamp = new Date().toISOString();

            allSockets.forEach((user) => {
                if (user.room === currUser.room) {
                    user.socket.send(JSON.stringify({
                        type: "chat",
                        payload: {
                            message: messageText,
                            username: currUser.username,
                            isSelf: user.socket === socket,
                            timestamp: timestamp
                        }
                    }));
                }
            });
        }

        // ─── TYPING INDICATOR — THIS WAS MISSING! ─────────────────────────
        if (parsedMsg.type === "typing") {
            const currUser = allSockets.find((x) => x.socket === socket);
            
            //Critical: Check if user exists before broadcasting
            if (!currUser) {
                console.log("⚠️ Typing event from unknown socket");
                return;
            }

            // Broadcast to EVERYONE ELSE in the same room (not to sender)
            allSockets.forEach((user) => {
                if (user.room === currUser.room && user.socket !== socket) {
                    user.socket.send(JSON.stringify({
                        type: "typing",
                        payload: {
                            username: currUser.username
                        }
                    }));
                }
            });
        }

        // ─── Error Handling ───────────────────────────────────────────────
        if (parsedMsg.type === "error") {
            console.log("Client error:", parsedMsg.payload);
        }
    });

    // ─── Disconnect Handler ───────────────────────────────────────────────────
    socket.on("close", () => {
        const leavingUser = allSockets.find((x) => x.socket === socket);

        if (leavingUser) {
            const timestamp = new Date().toISOString();

            allSockets.forEach((user) => {
                if (user.room === leavingUser.room && user.socket !== socket) {
                    user.socket.send(JSON.stringify({
                        type: "user-left",
                        payload: {
                            message: `${leavingUser.username} left the room`,
                            timestamp: timestamp
                        }
                    }));
                }
            });

            cleanupUserData(leavingUser.username);
        }

        allSockets = allSockets.filter((x) => x.socket !== socket);
    });
});

// ─── Heartbeat Interval ──────────────────────────────────────────────────────
const heartbeatInterval = setInterval(() => {
    wss.clients.forEach((ws) => {
        if (ws.isAlive === false) {
            return ws.terminate();
        }
        ws.isAlive = false;
        ws.ping();
    });
}, 30000);

wss.on("close", () => {
    clearInterval(heartbeatInterval);
});









// import { WebSocketServer } from "ws";

// const wss = new WebSocketServer({ port: 8080 });

// let allSockets = [];

// // ─── Rate Limiting Store ──────────────────────────────────────────────────────
// // Tracks message timestamps per username
// const userMessageLog = {};

// const RATE_LIMIT_MAX = 10;       // max messages
// const RATE_LIMIT_WINDOW = 5000;  // per 5 seconds

// function generateRoomID() {
//     return Math.random().toString(36).substring(2, 8).toUpperCase();
// }

// // ─── Helper: Check Rate Limit ─────────────────────────────────────────────────
// function isRateLimited(username) {
//     const now = Date.now();

//     if (!userMessageLog[username]) {
//         userMessageLog[username] = [];
//     }

//     // Remove timestamps older than the window
//     userMessageLog[username] = userMessageLog[username].filter(
//         (t) => now - t < RATE_LIMIT_WINDOW
//     );

//     if (userMessageLog[username].length >= RATE_LIMIT_MAX) {
//         return true; // blocked
//     }

//     userMessageLog[username].push(now);
//     return false; // allowed
// }

// // ─── Helper: Clean up rate limit data when user leaves ────────────────────────
// function cleanupUserData(username) {
//     delete userMessageLog[username];
// }

// // ─── WebSocket Connection ─────────────────────────────────────────────────────
// wss.on("connection", function (socket) {

//     // Heartbeat to detect dead connections
//     socket.isAlive = true;

//     socket.on("pong", () => {
//         socket.isAlive = true;
//     });

//     socket.on("message", (messages) => {
//         let parsedMsg;

//         // ─── Input Validation: Safe JSON Parse ────────────────────────────
//         try {
//             parsedMsg = JSON.parse(messages.toString());
//         } catch (err) {
//             socket.send(JSON.stringify({
//                 type: "error",
//                 payload: { message: "Invalid message format" }
//             }));
//             return;
//         }

//         // Validate that type exists
//         if (!parsedMsg.type) {
//             socket.send(JSON.stringify({
//                 type: "error",
//                 payload: { message: "Message type is required" }
//             }));
//             return;
//         }

//         // ─── Generate Room ────────────────────────────────────────────────
//         if (parsedMsg.type === "generate-room") {
//             const newRoom = generateRoomID();

//             socket.send(JSON.stringify({
//                 type: "room-generated",
//                 payload: { roomId: newRoom }
//             }));
//         }

//         // ─── Join Room ────────────────────────────────────────────────────
//         if (parsedMsg.type === "join") {
//             const { roomId, username } = parsedMsg.payload || {};

//             // Validate inputs
//             if (!roomId || !roomId.trim()) {
//                 socket.send(JSON.stringify({
//                     type: "error",
//                     payload: { message: "Room ID is required" }
//                 }));
//                 return;
//             }

//             if (!username || !username.trim()) {
//                 socket.send(JSON.stringify({
//                     type: "error",
//                     payload: { message: "Username is required" }
//                 }));
//                 return;
//             }

//             if (username.trim().length > 20) {
//                 socket.send(JSON.stringify({
//                     type: "error",
//                     payload: { message: "Username must be 20 characters or less" }
//                 }));
//                 return;
//             }

//             // Remove from previous room if exists
//             const existingUser = allSockets.find((x) => x.socket === socket);
//             if (existingUser) {
//                 allSockets = allSockets.filter((x) => x.socket !== socket);
//             }

//             // Add to new room
//             const cleanUsername = username.trim();
//             allSockets.push({
//                 socket,
//                 room: roomId.trim(),
//                 username: cleanUsername
//             });

//             // Confirm join to user
//             socket.send(JSON.stringify({
//                 type: "joined",
//                 payload: {
//                     roomId: roomId.trim(),
//                     message: `You joined room ${roomId.trim()}`
//                 }
//             }));

//             // Notify others in room
//             allSockets.forEach((user) => {
//                 if (user.room === roomId.trim() && user.socket !== socket) {
//                     user.socket.send(JSON.stringify({
//                         type: "user-joined",
//                         payload: {
//                             message: `${cleanUsername} joined the room`,
//                             timestamp: new Date().toISOString()
//                         }
//                     }));
//                 }
//             });
//         }

//         // ─── Chat Message ─────────────────────────────────────────────────
//         if (parsedMsg.type === "chat") {
//             const currUser = allSockets.find((x) => x.socket === socket);
//             if (!currUser) return;

//             const messageText = parsedMsg.payload?.message?.trim();

//             // Validate message content
//             if (!messageText) {
//                 socket.send(JSON.stringify({
//                     type: "error",
//                     payload: { message: "Message cannot be empty" }
//                 }));
//                 return;
//             }

//             if (messageText.length > 1000) {
//                 socket.send(JSON.stringify({
//                     type: "error",
//                     payload: { message: "Message must be under 1000 characters" }
//                 }));
//                 return;
//             }

//             // Check rate limit
//             if (isRateLimited(currUser.username)) {
//                 socket.send(JSON.stringify({
//                     type: "error",
//                     payload: { message: "You are sending messages too fast. Please slow down." }
//                 }));
//                 return;
//             }

//             // Broadcast to room
//             const timestamp = new Date().toISOString();

//             allSockets.forEach((user) => {
//                 if (user.room === currUser.room) {
//                     user.socket.send(JSON.stringify({
//                         type: "chat",
//                         payload: {
//                             message: messageText,
//                             username: currUser.username,
//                             isSelf: user.socket === socket,
//                             timestamp: timestamp
//                         }
//                     }));
//                 }
//             });
//         }

//         // ─── Typing Indicator ─────────────────────────────────────────────
//         if (parsedMsg.type === "typing") {
//             const currUser = allSockets.find((x) => x.socket === socket);
//             if (!currUser) return;

//             allSockets.forEach((user) => {
//                 if (user.room === currUser.room && user.socket !== socket) {
//                     user.socket.send(JSON.stringify({
//                         type: "typing",
//                         payload: {
//                             username: currUser.username
//                         }
//                     }));
//                 }
//             });
//         }
//     });

//     // ─── Disconnect Handler ───────────────────────────────────────────────────
//     socket.on("close", () => {
//         const leavingUser = allSockets.find((x) => x.socket === socket);

//         if (leavingUser) {
//             const timestamp = new Date().toISOString();

//             // Notify room
//             allSockets.forEach((user) => {
//                 if (user.room === leavingUser.room && user.socket !== socket) {
//                     user.socket.send(JSON.stringify({
//                         type: "user-left",
//                         payload: {
//                             message: `${leavingUser.username} left the room`,
//                             timestamp: timestamp
//                         }
//                     }));
//                 }
//             });

//             // Clean up rate limit data
//             cleanupUserData(leavingUser.username);
//         }

//         allSockets = allSockets.filter((x) => x.socket !== socket);
//     });
// });

// // ─── Heartbeat Interval: Detect Dead Connections ──────────────────────────────
// const heartbeatInterval = setInterval(() => {
//     wss.clients.forEach((ws) => {
//         if (ws.isAlive === false) {
//             return ws.terminate();
//         }
//         ws.isAlive = false;
//         ws.ping();
//     });
// }, 30000); // every 30 seconds

// wss.on("close", () => {
//     clearInterval(heartbeatInterval);
// });

// console.log("WebSocket server running on ws://localhost:8080");






// // import { WebSocketServer, WebSocket } from "ws";

// // //create a ws server
// // const wss = new WebSocketServer({ port : 8080 });


// // interface User {
// //     socket: WebSocket,
// //     room: string,
// //     username: string
// // }

// // let allSockets: User[] = [];

// // //Now we generate random roomId and send to user when they wanna join a room
// // function generateRoomID(){
// //     return Math.random().toString(36).substring(2,8).toUpperCase();
// // }


// // wss.on("connection" , function(socket){

// //     //Now we want that whenever a new msg comes onto our server on a socket 
// //     //we broadcast it to each user on that socket
// //     socket.on("message", (messages) => {

// //         // console.log("msg received " + messages.toString())

// //         //Now we want to implement rooms for our application
// //         //ie we will have users join to specific rooms based on what room they wanna join
// //         //they send us a msg of type {"type" : "join"/"chat", "payload": {"roomId": "red"/"123"/"1234gshydb"}}
// //         //if they wanna join a room, then they would send type === join , else if they wanna chat they send type === chat
// //         //so we receive msg as string in webSockets => so first we need to parse it
// //         const parsedMsg = JSON.parse(messages.toString());

// //         //handling the "generate-room" payload
// //         if(parsedMsg.type === "generate-room"){
// //             const newRoom = generateRoomID();

// //             //Now send it back to user so that he can join this room using roomId
// //             socket.send(JSON.stringify({
// //                 type: "room-generated",
// //                 payload: {
// //                     roomId: newRoom
// //                 }
// //             }));
// //         }

// //         //Now based on type of msg -> we decide to either push this socket into our array
// //         //or broadcast the msg to all users in current room
// //         if(parsedMsg.type === "join"){
// //             const {roomId , username} = parsedMsg.payload;

// //             //check if the user is already joined in a room
// //             const existingUser = allSockets.find(x => x.socket === socket);

// //             if(existingUser){
// //                 //then remove his prev room, to be able to join new room
// //                 allSockets = allSockets.filter(x => x.socket !== socket)
// //             }



// //             //now add user to the room
// //             allSockets.push({
// //                 socket,
// //                 room: roomId,
// //                 username: username || "Anonymous"
// //             })



// //             //notify current user that he successfully joined the room
// //             socket.send(JSON.stringify({
// //                 type: "joined",
// //                 payload: {
// //                     roomId,
// //                     message: `you joined room ${roomId}`
// //                 }
// //             }));



// //             //notify all other users in current room about this new user
// //             allSockets.forEach(user => {
// //                 if(user.room === roomId && user.socket !== socket){
// //                     user.socket.send(JSON.stringify({
// //                         type: "user-joined",
// //                         payload: {
// //                             message: `${username} joined the room`
// //                         }
// //                     }));
// //                 }
// //             });
// //         } 

// //         //client wants to send msg to veryone in the room

// //         if(parsedMsg.type === "chat"){
// //             //then we need to send all the users in current room the msg sent by this user
// //             const currUser = allSockets.find((x) => x.socket == socket);

// //             if(!currUser) return;

// //             allSockets.forEach(user => {
// //                 if(user.room === currUser.room){
// //                     user.socket.send(JSON.stringify({
// //                         type: "chat",
// //                         payload: {
// //                             message: parsedMsg.payload.message,
// //                             username: currUser.username,

// //                             // So the frontend can differentiate between sent and received msgs
// //                             isSelf: user.socket === socket
// //                         }
// //                     }));
// //                 }
// //             })
// //             // for(let i=0 ; i < allSockets.length ; i++){
// //             //     if(allSockets[i].room === currUserRoom){
// //             //         allSockets[i]?.socket.send(parsedMsg.payload.message)
// //             //     }
// //             // }
// //         }

// //         //Now we want to send the received msg back to all sockets(broadcast)
// //         // for(let i=0 ; i < allSockets.length ; i++){
// //         //     const s = allSockets[i];
// //         //     s.send(e.toString() + " : sent from the server");
// //         // }
// //         // socket.send(e.toString() + " sent by User " + userCnt);
// //     });



// //     // Remove user from room when they disconnect
// //     socket.on("close", () => {
// //         const leavingUser = allSockets.find(x => x.socket === socket);

// //         if (leavingUser) {
// //             // Notify everyone in the room that this user left
// //             allSockets.forEach(user => {
// //                 if (user.room === leavingUser.room && user.socket !== socket) {
// //                     user.socket.send(JSON.stringify({
// //                         type: "user-left",
// //                         payload: {
// //                             message: `${leavingUser.username} left the room`
// //                         }
// //                     }));
// //                 }
// //             });
// //         }

// //         allSockets = allSockets.filter(x => x.socket !== socket);
// //     });


// //     //now if one user gets disconnected, then we remove its socket from array
// //     //so that we need not send this user the msg
// //     // socket.on("disconnect", () => {
// //     //     allSockets = allSockets.filter(x => x != socket);
// //     // })

// //     //if we want to send msgs to client via server
// //     //so we send on socket -> which is like the full-duplex connection btwn client and server
// //     // setInterval(() => {
// //     //     socket.send("val is " + Math.random());
// //     // }, 500)

// //     //and if we want to know that what all msgs the client has been sending to us
// //     //then we can use socket.on("message",callback) , ie we have to listen to event listener "message" to listen what client is sending to us
// //     // socket.on("message" , (e) => { 
// //     //     if(e.toString() == "ping"){
// //     //         socket.send("pong");
// //     //     }
// //     // })
// // })
