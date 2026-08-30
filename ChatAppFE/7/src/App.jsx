import { useEffect, useRef, useState, useCallback } from 'react';
import './App.css';

const WS_URL = "ws://localhost:8080";
const MAX_MESSAGE_LENGTH = 1000;
const RECONNECT_BASE_DELAY = 2000;  // 2 seconds
const RECONNECT_MAX_DELAY = 15000;  // 15 seconds max

// ─── Status Badge Component (Moved outside to prevent re-creation) ────────────
function StatusBadge({ connectionStatus }) {
    const statusConfig = {
        connected:    { color: "bg-green-500",  text: "Connected",    textColor: "text-green-600" },
        connecting:   { color: "bg-yellow-500", text: "Connecting...", textColor: "text-yellow-600" },
        reconnecting: { color: "bg-orange-500", text: "Reconnecting...", textColor: "text-orange-600" },
        disconnected: { color: "bg-red-500",    text: "Disconnected", textColor: "text-red-600" }
    };

    const config = statusConfig[connectionStatus] || statusConfig.disconnected;

    return (
        <div className={`flex items-center gap-1.5 text-xs font-medium ${config.textColor}`}>
            <span className={`w-2 h-2 rounded-full ${config.color} ${
                connectionStatus === "reconnecting" || connectionStatus === "connecting"
                    ? "animate-pulse"
                    : ""
            }`} />
            {config.text}
        </div>
    );
}

function App() {
    const [socket, setSocket] = useState(null);
    const [roomId, setRoomId] = useState("");
    const [inputRoomId, setInputRoomId] = useState("");
    const [username, setUsername] = useState("");
    const [messages, setMessages] = useState([]);
    const [hasJoined, setHasJoined] = useState(false);
    const [inputMessage, setInputMessage] = useState("");
    const [typingUser, setTypingUser] = useState("");
    const [connectionStatus, setConnectionStatus] = useState("disconnected");

    const messagesEndRef = useRef(null);
    const reconnectAttempt = useRef(0);
    const reconnectTimer = useRef(null);
    const typingTimer = useRef(null);
    const isTypingRef = useRef(false);        
    const typingClearTimerRef = useRef(null);  

    // ─── REFS TO PREVENT WEBSOCKET RECREATION ON KEYSTROKES ────────────────────
    const usernameRef = useRef(username);
    const roomIdRef = useRef(roomId);
    const hasJoinedRef = useRef(hasJoined);

    // Keep references synchronized with state silently
    useEffect(() => { usernameRef.current = username; }, [username]);
    useEffect(() => { roomIdRef.current = roomId; }, [roomId]);
    useEffect(() => { hasJoinedRef.current = hasJoined; }, [hasJoined]);

    // ─── Auto-scroll to bottom on new messages ───────────────────────────────
    useEffect(() => {
        messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }, [messages]);


    // ─── WebSocket Connection (Zero state dependencies inside []!) ────────────
    const connectWebSocket = useCallback(() => {
        setConnectionStatus("connecting");

        const ws = new WebSocket(WS_URL);

        ws.onopen = () => {
            setConnectionStatus("connected");
            reconnectAttempt.current = 0; 

            // Auto-rejoin safely using Refs instead of state
            if (hasJoinedRef.current && roomIdRef.current && usernameRef.current) {
                ws.send(JSON.stringify({
                    type: "join",
                    payload: { roomId: roomIdRef.current, username: usernameRef.current }
                }));
            }
        };

        ws.onmessage = (ev) => {
            let data;
            try {
                data = JSON.parse(ev.data);
            } catch {
                return;
            }

            if (data.type === "room-generated") {
                setInputRoomId(data.payload.roomId);
            }

            if (data.type === "joined") {
                setRoomId(data.payload.roomId);
                setHasJoined(true);
                setMessages([{
                    text: data.payload.message,
                    username: "System",
                    isSelf: false,
                    isSystem: true,
                    timestamp: new Date().toISOString()
                }]);
            }

            if (data.type === "chat") {
                setMessages((prev) => [...prev, {
                    text: data.payload.message,
                    username: data.payload.username,
                    isSelf: data.payload.isSelf,
                    isSystem: false,
                    timestamp: data.payload.timestamp
                }]);
            }

            if (data.type === "user-joined" || data.type === "user-left") {
                setMessages((prev) => [...prev, {
                    text: data.payload.message,
                    username: "System",
                    isSelf: false,
                    isSystem: true,
                    timestamp: data.payload.timestamp
                }]);
            }

            if (data.type === "typing") {
                setTypingUser(data.payload.username);

                if (typingClearTimerRef.current) {
                    clearTimeout(typingClearTimerRef.current);
                }

                typingClearTimerRef.current = setTimeout(() => {
                    setTypingUser("");
                }, 2000);
            }

            if (data.type === "error") {
                setMessages((prev) => [...prev, {
                    text: `⚠️ ${data.payload.message}`,
                    username: "System",
                    isSelf: false,
                    isSystem: true,
                    timestamp: new Date().toISOString()
                }]);
            }
        };

        ws.onclose = () => {
            setConnectionStatus("disconnected");

            // Reconnection strategy using Ref safely
            if (hasJoinedRef.current) {
                setConnectionStatus("reconnecting");
                const delay = Math.min(
                    RECONNECT_BASE_DELAY * Math.pow(2, reconnectAttempt.current),
                    RECONNECT_MAX_DELAY
                );
                reconnectAttempt.current += 1;

                reconnectTimer.current = setTimeout(() => {
                    connectWebSocket();
                }, delay);
            }
        };

        ws.onerror = () => {
            ws.close(); 
        };

        setSocket(ws);
    }, []); //Empty dependency array prevents WebSocket from rebuilding on typing!

    // ─── Initial Connection Setup ────────────────────────────────────────────
    useEffect(() => {
        connectWebSocket();

        return () => {
            clearTimeout(reconnectTimer.current);
            clearTimeout(typingClearTimerRef.current);
        };
    }, [connectWebSocket]);

    // ─── Room Actions ─────────────────────────────────────────────────────────
    function generateRoom() {
        if (!socket || connectionStatus !== "connected") return;
        socket.send(JSON.stringify({ type: "generate-room" }));
    }

    // Input Validation wrapper before sending payload
    function joinRoom() {
        if (!socket || !inputRoomId.trim() || !username.trim()) return;
        if (connectionStatus !== "connected") return;

        socket.send(JSON.stringify({
            type: "join",
            payload: { roomId: inputRoomId.trim(), username: username.trim() }
        }));
    }

    // ─── Send Chat Message ────────────────────────────────────────────────────
    function sendMessage() {
        const msg = inputMessage.trim();

        if (!socket || !msg) return;
        if (connectionStatus !== "connected") return;
        if (msg.length > MAX_MESSAGE_LENGTH) return;

        socket.send(JSON.stringify({
            type: "chat",
            payload: { message: msg }
        }));

        setInputMessage("");
    }

    // ─── Outgoing Typing Handler (Throttled) ──────────────────────────────────
    function handleTyping(e) {
        setInputMessage(e.target.value);

        if (!socket || connectionStatus !== "connected") return;

        if (!isTypingRef.current) {
            isTypingRef.current = true;
            socket.send(JSON.stringify({ type: "typing" }));
        }

        clearTimeout(typingTimer.current);
        typingTimer.current = setTimeout(() => {
            isTypingRef.current = false;
        }, 1500);
    }

    // ─── Date Formatter Helper ───────────────────────────────────────────────
    function formatTime(timestamp) {
        if (!timestamp) return "";
        const date = new Date(timestamp);
        return date.toLocaleTimeString([], {
            hour: "2-digit",
            minute: "2-digit"
        });
    }

    return (
        <div className="flex justify-center items-center h-screen w-screen bg-gray-200">

            {/* ─── Join Screen View ──────────────────────────────────────────── */}
            {!hasJoined ? (
                <div className="bg-white rounded-2xl shadow-lg p-8 flex flex-col gap-4 w-96">
                    <h1 className="text-2xl font-bold text-center mb-1">💬 Chat App</h1>
                    <p className="text-gray-500 text-sm text-center mb-2">
                        Join a room to start chatting
                    </p>

                    <StatusBadge connectionStatus={connectionStatus} />

                    <input
                        type="text"
                        placeholder="Enter your username"
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        maxLength={20}
                        className="border border-gray-300 p-3 rounded-lg focus:outline-none focus:ring-2 focus:ring-cyan-400"
                        disabled={connectionStatus !== "connected"}
                    />

                    <input
                        type="text"
                        placeholder="Enter Room ID or generate one"
                        value={inputRoomId}
                        onChange={(e) => setInputRoomId(e.target.value.toUpperCase())}
                        maxLength={6}
                        className="border border-gray-300 p-3 rounded-lg focus:outline-none focus:ring-2 focus:ring-cyan-400 font-mono tracking-widest text-center"
                        disabled={connectionStatus !== "connected"}
                    />

                    <button
                        onClick={generateRoom}
                        disabled={connectionStatus !== "connected"}
                        className="bg-emerald-500 hover:bg-emerald-600 disabled:bg-gray-300 text-white px-4 py-2.5 rounded-lg cursor-pointer transition-colors font-medium"
                    >
                        Generate Room ID
                    </button>

                    <button
                        onClick={joinRoom}
                        disabled={connectionStatus !== "connected" || !inputRoomId.trim() || !username.trim()}
                        className="bg-cyan-600 hover:bg-cyan-700 disabled:bg-gray-300 text-white px-4 py-2.5 rounded-lg cursor-pointer transition-colors font-medium"
                    >
                        Join Room
                    </button>
                </div>
            ) : (

                /* ─── Active Chat Screen View ────────────────────────────────── */
                <div className="bg-white rounded-2xl shadow-lg flex flex-col w-[480px] h-[650px] overflow-hidden">

                    {/* Room Header */}
                    <div className="px-6 py-4 border-b border-gray-100 flex justify-between items-center bg-gray-50">
                        <div>
                            <h1 className="text-lg font-bold text-gray-800">
                                Room: <span className="font-mono text-cyan-600">{roomId}</span>
                            </h1>
                            <p className="text-xs text-gray-500">
                                Chatting as <span className="font-semibold">{username}</span>
                            </p>
                        </div>
                        <StatusBadge connectionStatus={connectionStatus} />
                    </div>

                    {/* Messages Scroll Area */}
                    <div className="flex-1 overflow-y-auto px-4 py-3 flex flex-col gap-2 bg-gray-50">
                        {messages.map((msg, idx) => (
                            <div
                                key={idx}
                                className={`flex ${msg.isSelf ? "justify-end" : "justify-start"}`}
                            >
                                {msg.isSystem ? (
                                    <div className="text-center w-full py-1">
                                        <p className="text-gray-400 text-xs bg-gray-200 inline-block px-3 py-1 rounded-full">
                                            {msg.text}
                                        </p>
                                        <p className="text-[10px] text-gray-300 mt-0.5">
                                            {formatTime(msg.timestamp)}
                                        </p>
                                    </div>
                                ) : (
                                    <div className="max-w-[75%]">
                                        {!msg.isSelf && (
                                            <p className="text-xs font-bold text-gray-600 mb-0.5 ml-1">
                                                {msg.username}
                                            </p>
                                        )}
                                        <div
                                            className={`p-3 rounded-2xl ${
                                                msg.isSelf
                                                    ? "bg-cyan-600 text-white rounded-br-md"
                                                    : "bg-white text-gray-800 border border-gray-200 rounded-bl-md"
                                            }`}
                                        >
                                            <p className="text-sm break-words whitespace-pre-wrap">
                                                {msg.text}
                                            </p>
                                        </div>
                                        <p className={`text-[10px] text-gray-400 mt-0.5 ${
                                            msg.isSelf ? "text-right mr-1" : "ml-1"
                                        }`}>
                                            {formatTime(msg.timestamp)}
                                        </p>
                                    </div>
                                )}
                            </div>
                        ))}

                        {/* Real-time Typing Indicator Status Bubble */}
                        {typingUser && (
                            <div className="flex justify-start">
                                <div className="bg-white border border-gray-200 px-4 py-2 rounded-2xl rounded-bl-md shadow-sm">
                                    <p className="text-xs text-gray-400 italic">
                                        {typingUser} is typing
                                        <span className="animate-pulse">...</span>
                                    </p>
                                </div>
                            </div>
                        )}

                        <div ref={messagesEndRef} />
                    </div>

                    {/* Footer Controls */}
                    <div className="px-4 py-3 border-t border-gray-100 bg-white">
                        <div className="flex justify-between items-center mb-1">
                            <span className="text-[10px] text-gray-400">
                                {connectionStatus !== "connected"
                                    ? "⚠️ Not connected — messages won't send"
                                    : ""
                                }
                            </span>
                            <span className={`text-[10px] ${
                                inputMessage.length > MAX_MESSAGE_LENGTH
                                    ? "text-red-500 font-bold"
                                    : "text-gray-400"
                            }`}>
                                {inputMessage.length}/{MAX_MESSAGE_LENGTH}
                            </span>
                        </div>

                        <div className="flex gap-2">
                            <input
                                type="text"
                                placeholder={
                                    connectionStatus === "connected"
                                        ? "Type your message..."
                                        : "Reconnecting..."
                                }
                                value={inputMessage}
                                onChange={handleTyping}
                                onKeyDown={(e) => e.key === "Enter" && sendMessage()}
                                maxLength={MAX_MESSAGE_LENGTH}
                                disabled={connectionStatus !== "connected"}
                                className="border border-gray-300 p-2.5 rounded-xl flex-1 text-sm
                                           focus:outline-none focus:ring-2 focus:ring-cyan-400
                                           disabled:bg-gray-100 disabled:text-gray-400"
                            />

                            <button
                                onClick={sendMessage}
                                disabled={
                                    connectionStatus !== "connected" ||
                                    !inputMessage.trim() ||
                                    inputMessage.length > MAX_MESSAGE_LENGTH
                                }
                                className="bg-cyan-600 hover:bg-cyan-700 disabled:bg-gray-300
                                           text-white px-5 py-2.5 rounded-xl cursor-pointer
                                           transition-colors font-medium text-sm"
                            >
                                Send
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}

export default App;







// import { useEffect, useRef, useState } from 'react'
// import './App.css'


// interface Messages {
//   text: string,
//   username: string,
//   isSelf: boolean,
//   isSystem: boolean
// }

// function App() {
//   const [socket, setSocket] = useState<WebSocket | null>(null);
//   const [roomId, setRoomId] = useState("");
//   const [inputRoomId, setInputRoomId] = useState("");
//   const [username, setUsername] = useState("");
//   const [messages, setMessages] = useState<Messages[]>([]);
//   const [hasJoined, setHasJoined] = useState(false);
//   const inputRef = useRef(null);

//   useEffect(() => {
//     const ws = new WebSocket("ws://localhost:8080");
//     setSocket(ws);

//     ws.onmessage = (ev) => {
//       const data = JSON.parse(ev.data);

//       if (data.type === "room-generated") {
//         // Auto-fill the room ID input with the generated room ID
//         setInputRoomId(data.payload.roomId);
//       }

//       if (data.type === "joined") {
//         setRoomId(data.payload.roomId);
//         setHasJoined(true);
//       }

//       if (data.type === "chat") {
//         setMessages(prev => [...prev, {
//           text: data.payload.message,
//           username: data.payload.username,
//           isSelf: data.payload.isSelf,
//           isSystem: false
//         }]);
//       }

//       if (data.type === "user-joined" || data.type === "user-left") {
//         // Show system messages like "Alice joined the room"
//         setMessages(prev => [...prev, {
//           text: data.payload.message,
//           username: "System",
//           isSelf: false,
//           isSystem: true
//         }]);
//       }
//     };

//     return () => ws.close();

//   }, []);


//   //function to ask server to create a room for user
//   function generateRoom(){
//     if(!socket) return;
//     socket.send(JSON.stringify({type: "generate-room"}));
//   }

//   // Join a room using the room ID we either generated or typed in
//   function joinRoom() {
//     if (!socket || !inputRoomId || !username) return;
//     socket.send(JSON.stringify({
//       type: "join",
//       payload: { roomId: inputRoomId, username }
//     }));
//   }

//   // Send a chat message to everyone in our room
//   function sendMessage() {
//     const msg = inputRef.current?.value;
//     if (!socket || !msg) return;

//     socket.send(JSON.stringify({
//       type: "chat",
//       payload: { message: msg }
//     }));

//     if (inputRef.current) inputRef.current?.value = "";
//   }




//   return (
//     <div className="flex justify-center items-center h-screen w-screen bg-gray-200">

//     {/* Step 1: Enter username, generate/enter room ID, then join */}
//     {!hasJoined ? (
//       <div className="bg-white rounded-lg p-8 flex flex-col gap-4 w-96">
//         <h1 className="text-xl font-bold text-center mb-2">Join a Room</h1>

//         {/* Username Input */}
//         <input
//           type="text"
//           placeholder="Enter your username"
//           value={username}
//           onChange={(e) => setUsername(e.target.value)}
//           className="border p-2 rounded"
//         />

//         {/* Room ID Input */}
//         <input
//           type="text"
//           placeholder="Enter Room ID or generate one"
//           value={inputRoomId}
//           onChange={(e) => setInputRoomId(e.target.value)}
//           className="border p-2 rounded"
//         />

//         {/* Generate Room ID Button */}
//         <button
//           onClick={generateRoom}
//           className="bg-emerald-500 text-white px-4 py-2 rounded cursor-pointer">

//           Generate Room ID

//         </button>

//         {/* Join Room Button */}
//         <button
//           onClick={joinRoom}
//           className="bg-cyan-600 text-white px-4 py-2 rounded cursor-pointer">

//           Join Room

//         </button>
//       </div>
//     ) : (

//       //Chat UI after joining
      
//       <div className="bg-white rounded-lg p-8 flex flex-col gap-4 w-120 h-[600px]">
//         <h1 className="text-xl font-bold">Room: {roomId}</h1>

//         {/* Messages */}
//         <div className="flex-1 overflow-y-auto flex flex-col gap-2">

//           {messages.map((msg, idx) => (

//               <div key={idx} className={`flex ${msg.isSelf ? "justify-end" : "justify-start"}`}>

//                 {/* System messages like "rahul joined the room" */}

//                 {msg.isSystem ? (

//                   <p className="text-gray-400 text-sm text-center w-full">{msg.text}</p>

//                 ) : (

//                 <div className={`p-2 rounded-lg max-w-xs ${msg.isSelf ? "bg-cyan-600 text-white" : "bg-gray-100"}`}>

//                   {/* Show username only for messages from others */}
//                   {!msg.isSelf && <p className="text-xs font-bold">{msg.username}</p>}

//                   <p>{msg.text}</p>

//                 </div>

//                 )}

//               </div>

//           ))}

//         </div>

//         {/* Message Input */}
//         <div className="flex gap-2">

//           <input
//             ref={inputRef}
//             type="text"
//             placeholder="Type your message..."
//             className="border p-2 rounded flex-1"
//             onKeyDown={(e) => e.key === "Enter" && sendMessage()}
//           />

//           <button
//             onClick={sendMessage}
//             className="bg-cyan-600 text-white px-4 py-2 rounded cursor-pointer">

//             Send
            
//           </button>

//         </div>
//       </div>
//       )}
//     </div>
//     );



//   // const [socket, setSocket] = useState();
//   // const inputRef = useRef<HTMLInputElement>();

//   // //we want to send msgs to the backend
//   // function sendMessage(){
//   //   const msg = inputRef.current?.value;

//   //   //for this we want the socket/channel formed btwn server and client
//   //   //so we store it in a state variable
//   //   if(!socket) return;
    
//   //   //@ts-ignore
//   //   socket.send(msg);
//   // }

//   // //we want that on mounting of dom, we get connected to our ws-backend
//   // useEffect(() => {
//   //   const ws = new WebSocket("ws://localhost:8080");
//   //   setSocket(ws);

//   //   //when there is a msg from server for us , we display it using alert
//   //   ws.onmessage = (ev) => {
//   //     console.log(ev.data);
//   //   }
    
//   // },[])

//   // return (
//   //   <div className='flex justify-center items-center h-screen w-screen'>

//   //     <div className='bg-gray-100 rounded-lg p-8'>
//   //       <input ref={inputRef} 
//   //       type='text' 
//   //       placeholder='Message...'
//   //       className='border p-2 mr-2'>
//   //       </input>

//   //       <button 
//   //         onClick={sendMessage}
//   //         className='bg-blue-500 rounded text-white px-4 py-2'>
//   //           Send
//   //       </button>
//   //     </div>

//   //   </div>
//   // )
// }

// export default App
